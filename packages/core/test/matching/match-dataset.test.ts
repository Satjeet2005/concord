import { describe, expect, it } from 'vitest';
import { type InvLine, matchLines, type PoLine } from '../../src/index';
import fixture from '../fixtures/matching-dev.json';

type Row = {
  caseId: string;
  docFile: string;
  injections: string[];
  hasPo: boolean;
  poLines: PoLine[];
  invoiceLines: InvLine[];
  expectedPoLineNos: Array<number | null>;
};

const rows = fixture as unknown as Row[];

describe('line matching against the 160 generated dev invoices', () => {
  it('assigns every line to its labelled PO line (or leaves it unmatched), for every invoice with a PO', () => {
    const wrong: string[] = [];
    for (const row of rows.filter((r) => r.hasPo)) {
      const got = matchLines(row.invoiceLines, row.poLines).map((m) => m.poLineNo);
      const want = row.invoiceLines
        .map((l, i) => ({ no: l.lineNo, want: row.expectedPoLineNos[i] ?? null }))
        .sort((a, b) => a.no - b.no)
        .map((x) => x.want);
      if (JSON.stringify(got) !== JSON.stringify(want)) {
        wrong.push(`${row.caseId}/${row.docFile} [${row.injections}]: want ${want} got ${got}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('is not vacuous: it covers unit mismatches, unmatched lines, splits and many-line POs', () => {
    const withPo = rows.filter((r) => r.hasPo);
    const has = (k: string) => withPo.filter((r) => r.injections.includes(k)).length;
    expect(has('unit_mismatch')).toBeGreaterThan(3);
    expect(has('unmatched_line')).toBeGreaterThan(3);
    expect(has('split_over_billing')).toBeGreaterThan(3);
    expect(withPo.some((r) => r.poLines.length >= 4)).toBe(true);
    expect(withPo.filter((r) => r.expectedPoLineNos.includes(null)).length).toBeGreaterThan(3);
  });
});
