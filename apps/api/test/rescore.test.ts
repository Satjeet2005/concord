import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModelsConfig } from '@concord/contracts';
import { describe, expect, it } from 'vitest';
import models from '../config/models.default.json';
import { type InvoiceLabel, resultOf } from '../src/extract/accuracy';
import { extractInvoice } from '../src/extract/extract-invoice';
import { oracleModel } from '../src/extract/oracle';
import { rescoreBatch, type StoredResult } from '../src/extract/rescore';
import type { BatchItem } from '../src/extract/run-batch';
import { memorySink } from '../src/llm/sinks';
import { parseBytes } from '../src/parse/parse-document';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import labels from './fixtures/parse/labels.json';

const dir = join(import.meta.dirname, 'fixtures/parse');
const entry = (labels as unknown as Record<string, InvoiceLabel>).classic as InvoiceLabel;
const bytes = new Uint8Array(readFileSync(join(dir, 'classic.pdf')));
const where = { caseId: 'c_1', docFile: 'invoice_1.pdf', layout: 'classic', injections: [] };
const item: BatchItem = { ...where, label: entry, bytes, contentId: 'sha256:1' };
const policy = { taxRoundingPaise: 100 };

async function firstRun() {
  const parsed = await parseBytes('x', bytes, new UnpdfExtractor());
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
    { contentId: 'x', stepKey: 'x', policy },
  );
  return resultOf(where, entry, ex);
}

describe('rescoreBatch', () => {
  it('stores the raw model output and the extracted values in each result', async () => {
    const r = await firstRun();
    expect(r.raw.first.length).toBeGreaterThan(10);
    expect(r.extracted.find((f) => f.key === 'header.grandTotal')?.norm).toBe(
      entry.fields.total_paise,
    );
  });

  it('gives the same scores from the stored output, with no model call', async () => {
    const r = await firstRun();
    const stored = JSON.parse(JSON.stringify(r)) as StoredResult;
    const out = await rescoreBatch({
      prior: [stored],
      items: [item],
      extractor: new UnpdfExtractor(),
      policy,
    });
    expect(out.failures).toEqual([]);
    expect(out.results).toHaveLength(1);
    expect(out.results[0]?.scores).toEqual(r.scores);
    expect(out.results[0]?.stats.calls).toBe(0);
  });

  it('applies the current grounding rule to the stored answer', async () => {
    const r = await firstRun();
    const stored = JSON.parse(JSON.stringify(r)) as StoredResult;
    // The model cites a label-only span for the grand total: the strict rule must not ground it.
    const first = (stored.raw?.first ?? []).map((e) =>
      e.f === 'grandTotal' ? { ...e, s: e.s.slice(0, 1).map((n) => Math.max(1, n - 1)) } : e,
    );
    const out = await rescoreBatch({
      prior: [{ ...stored, raw: { first, repair: null } }],
      items: [item],
      extractor: new UnpdfExtractor(),
      policy,
    });
    expect(out.results[0]?.scores.find((s) => s.key === 'header.grandTotal')?.ok).toBe(false);
  });

  it('reports an old report that stored no model output, instead of guessing', async () => {
    const r = await firstRun();
    const { raw: _raw, ...old } = r;
    const out = await rescoreBatch({
      prior: [old],
      items: [item],
      extractor: new UnpdfExtractor(),
      policy,
    });
    expect(out.results).toEqual([]);
    expect(out.failures[0]?.why).toMatch(/stored no model output/);
  });
});
