import { describe, expect, it } from 'vitest';
import {
  gstinInvalid,
  gstRateChecks,
  type NormInvoice,
  taxMathError,
  taxTypeMismatch,
} from '../../src/index';
import fixture from '../fixtures/gst-rules-dev.json';

type Row = {
  caseId: string;
  docFile: string;
  invoice: NormInvoice;
  poRatesBp: Record<string, number> | null;
  /** False for the tally layout, which prints no rate per line. */
  ratesPrinted: boolean;
  expected: Array<[string, string]>;
};

const rows = fixture as unknown as Row[];

function run(row: Row): string[] {
  const rates = row.poRatesBp
    ? Object.fromEntries(Object.entries(row.poRatesBp).map(([k, v]) => [Number(k), v]))
    : null;
  return [
    ...gstinInvalid(row.invoice),
    ...taxTypeMismatch(row.invoice),
    ...gstRateChecks(row.invoice, rates, {
      ratesPrinted: row.ratesPrinted,
      tolerancePaise: 100,
    }).exceptions,
    ...taxMathError(row.invoice, 100),
  ]
    .map((e) => `${e.code}|${e.subject}`)
    .sort();
}

describe('GST rules against the 160 generated dev invoices', () => {
  it('fire exactly the labelled GST codes: nothing missed, nothing extra', () => {
    const wrong: string[] = [];
    for (const row of rows) {
      const want = row.expected.map(([c, s]) => `${c}|${s}`).sort();
      const got = run(row);
      if (JSON.stringify(got) !== JSON.stringify(want)) {
        wrong.push(`${row.caseId}/${row.docFile}: want ${want.join(',')} got ${got.join(',')}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('is not vacuous: every code fires on some invoice and is quiet on others', () => {
    for (const code of [
      'GSTIN_INVALID',
      'TAX_TYPE_MISMATCH',
      'GST_RATE_INVALID',
      'TAX_MATH_ERROR',
    ]) {
      const firing = rows.filter((r) => r.expected.some(([c]) => c === code)).length;
      expect(firing).toBeGreaterThan(3);
      expect(rows.length - firing).toBeGreaterThan(50);
    }
  });
});
