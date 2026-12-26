import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spanText } from '@concord/core';
import { describe, expect, it } from 'vitest';
import { parseBytes } from '../src/parse/parse-document';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import { type HeaderFields, missingHeaderValues } from './helpers/labels-in-text';

/**
 * T-16 Done-when: for every dev case, every labelled header value appears in the joined span text
 * of its invoice. Needs the rendered dev PDFs (`uv run datagen --seed 42`), which are not in git, so
 * it skips when they are absent. The `datagen-full` CI job renders them and sets REQUIRE_DEV_PDFS=1,
 * which turns a missing folder into a failure instead of a skip.
 */
const dir = process.env.DEV_SPLIT_DIR ?? join(import.meta.dirname, '../../../datagen/out/dev');
const have = existsSync(join(dir, 'docs'));
if (!have && process.env.REQUIRE_DEV_PDFS === '1') {
  throw new Error(`REQUIRE_DEV_PDFS is set but ${dir}/docs does not exist`);
}

describe.skipIf(!have)('parse step on every dev invoice', () => {
  it('finds every labelled header value in the joined span text', async () => {
    const extractor = new UnpdfExtractor();
    const failures: string[] = [];
    let checked = 0;
    let spans = 0;
    for (const f of readdirSync(join(dir, 'labels')).sort()) {
      const label = JSON.parse(readFileSync(join(dir, 'labels', f), 'utf8')) as {
        caseId: string;
        invoices: Array<{ docFile: string; fields: HeaderFields }>;
      };
      for (const inv of label.invoices) {
        const bytes = new Uint8Array(readFileSync(join(dir, 'docs', label.caseId, inv.docFile)));
        const r = await parseBytes(`${label.caseId}/${inv.docFile}`, bytes, extractor);
        checked++;
        if (!r.ok) {
          failures.push(`${label.caseId}/${inv.docFile}: ${r.reason}`);
          continue;
        }
        spans += r.doc.spans.length;
        const missing = missingHeaderValues(inv.fields, spanText(r.doc));
        if (missing.length > 0)
          failures.push(`${label.caseId}/${inv.docFile}: ${missing.join(', ')}`);
      }
    }
    expect(failures).toEqual([]);
    expect(checked).toBe(160);
    expect(spans / checked).toBeGreaterThan(50);
  });

  it('tally invoices print no GST rate per line (why line.gstRate is excluded from extraction accuracy)', async () => {
    const extractor = new UnpdfExtractor();
    let tally = 0;
    const printed: string[] = [];
    for (const f of readdirSync(join(dir, 'labels')).sort()) {
      const label = JSON.parse(readFileSync(join(dir, 'labels', f), 'utf8')) as {
        caseId: string;
        layout: string;
        invoices: Array<{ docFile: string }>;
      };
      if (label.layout !== 'tally') continue;
      for (const inv of label.invoices) {
        tally++;
        const bytes = new Uint8Array(readFileSync(join(dir, 'docs', label.caseId, inv.docFile)));
        const r = await parseBytes(`${label.caseId}/${inv.docFile}`, bytes, extractor);
        if (r.ok && r.doc.spans.some((s) => /\d\s*%|@\s*\d/.test(s.text))) {
          printed.push(`${label.caseId}/${inv.docFile}`);
        }
      }
    }
    expect(tally).toBe(31);
    expect(printed).toEqual([]);
  });
});
