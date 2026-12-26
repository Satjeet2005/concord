import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModelsConfig } from '@concord/contracts';
import { describe, expect, it } from 'vitest';
import models from '../config/models.default.json';
import { buildReport, type InvoiceLabel, resultOf } from '../src/extract/accuracy';
import { extractInvoice } from '../src/extract/extract-invoice';
import { oracleModel } from '../src/extract/oracle';
import { memorySink } from '../src/llm/sinks';
import { parseBytes } from '../src/parse/parse-document';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import labels from './fixtures/parse/labels.json';

/**
 * The scorer and the oracle must agree on every value the generator prints: the oracle answers from
 * the labels, so anything below 100% on a counted field is a scoring, normalisation or grounding
 * bug, not a model error. Same path as `scripts/eval-extract.ts --oracle`, on the five layout
 * fixtures (the full dev split is checked by that script).
 */
const dir = join(import.meta.dirname, 'fixtures/parse');

type Entry = { caseId: string; docFile: string; injections: string[] } & InvoiceLabel;

describe('oracle scores 100% on the five layout fixtures', () => {
  for (const [layout, entry] of Object.entries(labels as Record<string, Entry>)) {
    it(layout, async () => {
      const bytes = new Uint8Array(readFileSync(join(dir, `${layout}.pdf`)));
      const parsed = await parseBytes(`fixture/${layout}`, bytes, new UnpdfExtractor());
      if (!parsed.ok) throw new Error(`${layout}: ${parsed.reason}`);
      const model = oracleModel(() => ({ doc: parsed.doc, label: entry }));
      const cfg = ModelsConfig.parse(models);
      const ex = await extractInvoice(
        {
          models: cfg,
          prices: null,
          resolve: () => ({ model }),
          sink: memorySink(),
          sleep: async () => {},
        },
        parsed.doc,
        {
          contentId: 'sha256:fixture',
          stepKey: `fixture:${layout}`,
          policy: { taxRoundingPaise: 100 },
        },
      );
      const res = resultOf(
        { caseId: entry.caseId, docFile: entry.docFile, layout, injections: entry.injections },
        entry,
        ex,
      );
      const wrong = res.scores.filter((s) => !s.ok && !s.excluded);
      expect(wrong).toEqual([]);
      const report = buildReport([res]);
      expect(report.overall.accuracy).toBe(1);
      expect(report.overall.total).toBeGreaterThan(14);
      expect(res.invariantViolations).toEqual([]);
      expect(res.stats.failedBeforeRepair).toEqual([]);
      // This tally fixture is single-rate, so its line rates are derived from the tax total and
      // counted; nothing is left out. (Multi-rate tally invoices are excluded, see accuracy.ts.)
      // Only the optional line tax figure may be left out (a row that prints no single one).
      expect(report.excluded.filter((e) => e.name !== 'line.taxAmount')).toEqual([]);
      if (layout === 'tally') {
        const rates = ex.fields.filter((x) => x.scope === 'line' && x.field === 'gstRate');
        expect(rates).toHaveLength(entry.lines.length);
        for (const r of rates)
          expect(r).toMatchObject({ derived: true, norm: 1800, grounded: true });
      }
    });
  }

  it('is a real test: a wrong label makes it fail', async () => {
    const entry = (labels as Record<string, Entry>).classic as Entry;
    const bytes = new Uint8Array(readFileSync(join(dir, 'classic.pdf')));
    const parsed = await parseBytes('fixture/classic', bytes, new UnpdfExtractor());
    if (!parsed.ok) throw new Error('parse');
    const model = oracleModel(() => ({ doc: parsed.doc, label: entry }));
    const ex = await extractInvoice(
      {
        models: ModelsConfig.parse(models),
        prices: null,
        resolve: () => ({ model }),
        sink: memorySink(),
        sleep: async () => {},
      },
      parsed.doc,
      { contentId: 'x', stepKey: 'x', policy: { taxRoundingPaise: 100 } },
    );
    const wrongLabel: InvoiceLabel = {
      ...entry,
      fields: { ...entry.fields, total_paise: entry.fields.total_paise + 1 },
    };
    const res = resultOf(
      { caseId: 'c', docFile: 'd', layout: 'classic', injections: [] },
      wrongLabel,
      ex,
    );
    expect(res.scores.filter((s) => !s.ok && !s.excluded).map((s) => s.key)).toEqual([
      'header.grandTotal',
    ]);
  });

  it('raises FIELD_UNVERIFIED for a missing bank account only when the vendor master has one', async () => {
    const entry = (labels as Record<string, Entry>).classic as Entry;
    const bytes = new Uint8Array(readFileSync(join(dir, 'classic.pdf')));
    const parsed = await parseBytes('fixture/classic', bytes, new UnpdfExtractor());
    if (!parsed.ok) throw new Error('parse');
    // A model that returns no bank details although the invoice prints them.
    const noBank: Entry = {
      ...entry,
      fields: { ...entry.fields, bank_account: '', ifsc: '' },
    } as Entry;
    const model = oracleModel(() => ({ doc: parsed.doc, label: noBank }));
    const run = (vendorHasBank: boolean) =>
      extractInvoice(
        {
          models: ModelsConfig.parse(models),
          prices: null,
          resolve: () => ({ model }),
          sink: memorySink(),
          sleep: async () => {},
        },
        parsed.doc,
        { contentId: 'x', stepKey: 'x', policy: { taxRoundingPaise: 100, vendorHasBank } },
      );
    const keys = (ex: Awaited<ReturnType<typeof run>>) =>
      ex.fields.filter((f) => f.critical && !f.grounded).map((f) => f.key);
    expect(keys(await run(true))).toEqual(['header.bankAccount', 'header.ifsc']);
    expect(keys(await run(false))).toEqual([]);
  });
});
