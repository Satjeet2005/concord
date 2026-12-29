import { describe, expect, it } from 'vitest';
import { gstRateFromTotals, impliedSingleRate, type NormInvoice } from '../../src/index';
import fixture from '../fixtures/gst-rules-dev.json';

type Row = {
  caseId: string;
  docFile: string;
  invoice: NormInvoice;
  poRatesBp: Record<string, number> | null;
  expected: Array<[string, string]>;
};
const rows = fixture as unknown as Row[];

/** What the totals-based paths would see on an invoice that prints only its tax total. */
function view(row: Row) {
  const inv = row.invoice;
  const header = inv.cgstPaise + inv.sgstPaise + inv.igstPaise;
  const tax = header > 0 ? header : inv.lines.reduce((n, l) => n + l.taxPaise, 0);
  const rates = row.poRatesBp
    ? Object.fromEntries(Object.entries(row.poRatesBp).map(([k, v]) => [Number(k), v]))
    : null;
  return { inv, tax, rates };
}

describe('implied GST rate from the tax total, on all 160 dev invoices', () => {
  it('path 1 never picks a slab that differs from the labelled line rates', () => {
    const wrong: string[] = [];
    let derived = 0;
    for (const row of rows) {
      const { inv, tax } = view(row);
      const slab = impliedSingleRate({
        invoiceDate: inv.invoiceDate,
        taxablePaise: inv.lines.reduce((n, l) => n + l.taxablePaise, 0),
        taxPaise: tax,
        tolerancePaise: 100,
      });
      if (slab === null) continue;
      derived++;
      if (!inv.lines.every((l) => l.gstRateBp === slab)) wrong.push(`${row.caseId}/${row.docFile}`);
    }
    expect(wrong).toEqual([]);
    expect(derived).toBeGreaterThan(90);
  });

  it('path 2 fires only on invoices labelled GST_RATE_INVALID, and on every stale-rate invoice that has a PO and no single slab', () => {
    const fired: string[] = [];
    const extra: string[] = [];
    for (const row of rows) {
      const { inv, tax, rates } = view(row);
      if (rates === null) continue; // no PO: path 3, below
      const { exceptions: e } = gstRateFromTotals({
        invoiceDate: inv.invoiceDate,
        lines: inv.lines,
        printedTaxPaise: tax,
        poRatesBp: rates,
        tolerancePaise: 100,
      });
      if (e.length === 0) continue;
      fired.push(`${row.caseId}/${row.docFile}`);
      if (!row.expected.some(([c]) => c === 'GST_RATE_INVALID'))
        extra.push(`${row.caseId}/${row.docFile}`);
      expect(e).toHaveLength(1);
      expect(e[0]?.subject).toBe('invoice');
    }
    expect(extra).toEqual([]); // no false alarm on any of the other invoices
    expect(fired).toHaveLength(5);
  });

  it('path 3 (no PO) fires only on invoices labelled GST_RATE_INVALID, never on the others, and no dev invoice is over the line cap', () => {
    const fired: string[] = [];
    const extra: string[] = [];
    for (const row of rows) {
      const { inv, tax } = view(row);
      const r = gstRateFromTotals({
        invoiceDate: inv.invoiceDate,
        lines: inv.lines,
        printedTaxPaise: tax,
        poRatesBp: null,
        tolerancePaise: 100,
      });
      expect(r.notEvaluated).toBeUndefined();
      if (r.exceptions.length === 0) continue;
      fired.push(`${row.caseId}/${row.docFile}`);
      if (!row.expected.some(([c]) => c === 'GST_RATE_INVALID'))
        extra.push(`${row.caseId}/${row.docFile}`);
    }
    expect(extra).toEqual([]);
    expect(fired).toHaveLength(10); // was 9 before T-35: the tighter no-PO bound catches one more labelled invoice
    // the two tally invoices without a PO that motivated it
    expect(fired).toContain('c_0106/invoice_1.pdf');
    expect(fired).toContain('c_0153/invoice_1.pdf');
  });
});
