import { describe, expect, it } from 'vitest';
import {
  gstinInvalid,
  gstRateInvalid,
  type NormInvoice,
  type NormLine,
  taxMathError,
  taxTypeMismatch,
  validRatesOn,
} from '../../src/index';

// 27AAPFU0939F1ZV and 29AAGCB7383J1Z4 are the PRD's verified GSTINs.
const SUPPLIER = '27AAPFU0939F1ZV';
const BUYER = '29AAGCB7383J1Z4';

function line(over: Partial<NormLine> = {}): NormLine {
  return {
    lineNo: 1,
    qtyMilli: 10_000,
    unitPricePaise: 10_000,
    taxablePaise: 100_000,
    gstRateBp: 1800,
    taxPaise: 18_000,
    cgstPaise: 9_000,
    sgstPaise: 9_000,
    igstPaise: 0,
    ...over,
  };
}

/** A clean intra-state invoice: supplier in 27, place of supply 27, one 18% line. */
function invoice(over: Partial<NormInvoice> = {}): NormInvoice {
  return {
    invoiceDate: '2026-11-03',
    supplierGstin: SUPPLIER,
    buyerGstin: BUYER,
    placeOfSupply: '27',
    taxablePaise: 100_000,
    cgstPaise: 9_000,
    sgstPaise: 9_000,
    igstPaise: 0,
    totalPaise: 118_000,
    lines: [line()],
    ...over,
  };
}

/** The same invoice billed inter-state: place of supply 29, all tax as IGST. */
const interState = (over: Partial<NormInvoice> = {}): NormInvoice =>
  invoice({
    placeOfSupply: '29',
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 18_000,
    lines: [line({ cgstPaise: 0, sgstPaise: 0, igstPaise: 18_000 })],
    ...over,
  });

describe('GSTIN_INVALID', () => {
  it('does not fire for two valid GSTINs', () => {
    expect(gstinInvalid(invoice())).toEqual([]);
  });

  it('fires on a changed character (check digit) and names the field and the reason', () => {
    const bad = `${SUPPLIER.slice(0, 14)}W`;
    const [e, ...rest] = gstinInvalid(invoice({ supplierGstin: bad }));
    expect(rest).toEqual([]);
    expect(e).toMatchObject({
      code: 'GSTIN_INVALID',
      subject: 'field:supplier_gstin',
      severity: 'block',
      facts: { gstin: bad, reason: 'CHECK_DIGIT' },
    });
  });

  it('fires on a bad format and on an unknown state code', () => {
    expect(gstinInvalid(invoice({ supplierGstin: '27AAPFU0939F1Z' }))[0]?.facts.reason).toBe(
      'FORMAT',
    );
    expect(gstinInvalid(invoice({ supplierGstin: '28AAPFU0939F1ZV' }))[0]?.facts.reason).toBe(
      'STATE',
    );
  });

  it('checks the buyer GSTIN too, as its own subject', () => {
    const bad = `${BUYER.slice(0, 14)}0`;
    const found = gstinInvalid(invoice({ buyerGstin: bad }));
    expect(found.map((e) => e.subject)).toEqual(['field:buyer_gstin']);
  });

  it('does not fire for an absent buyer GSTIN (a missing field is FIELD_UNVERIFIED, not this)', () => {
    expect(gstinInvalid(invoice({ buyerGstin: null }))).toEqual([]);
    expect(gstinInvalid(invoice({ buyerGstin: '' }))).toEqual([]);
  });

  it('puts the total GST at risk: input credit', () => {
    const e = gstinInvalid(invoice({ supplierGstin: `${SUPPLIER.slice(0, 14)}W` }))[0];
    expect(e?.amountAtRiskPaise).toBe(18_000);
    const inter = gstinInvalid(interState({ supplierGstin: `${SUPPLIER.slice(0, 14)}W` }))[0];
    expect(inter?.amountAtRiskPaise).toBe(18_000);
  });
});

describe('TAX_TYPE_MISMATCH', () => {
  it('does not fire for correct CGST+SGST intra-state or IGST inter-state', () => {
    expect(taxTypeMismatch(invoice())).toEqual([]);
    expect(taxTypeMismatch(interState())).toEqual([]);
  });

  it('fires for IGST on an intra-state supply', () => {
    const inv = invoice({ cgstPaise: 0, sgstPaise: 0, igstPaise: 18_000 });
    expect(taxTypeMismatch(inv)).toMatchObject([
      {
        code: 'TAX_TYPE_MISMATCH',
        subject: 'invoice',
        severity: 'block',
        amountAtRiskPaise: 18_000,
      },
    ]);
  });

  it('fires for CGST/SGST on an inter-state supply', () => {
    const inv = interState({ cgstPaise: 9_000, sgstPaise: 9_000, igstPaise: 0 });
    expect(taxTypeMismatch(inv)).toHaveLength(1);
  });

  it('fires intra-state when CGST and SGST are both zero but tax is charged', () => {
    const inv = invoice({ cgstPaise: 0, sgstPaise: 0, igstPaise: 0 });
    expect(taxTypeMismatch(inv)).toHaveLength(1);
  });

  it('confirmed rule: never fires on an all-0% invoice, in either direction', () => {
    const zero = line({ gstRateBp: 0, taxPaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 });
    const base = { cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 100_000, lines: [zero] };
    expect(taxTypeMismatch(invoice(base))).toEqual([]);
    expect(taxTypeMismatch(interState(base))).toEqual([]);
  });

  it('uses the supplier state (GSTIN digits 1-2), not the buyer state', () => {
    // supplier 27, place of supply 29, billed as IGST: correct even though the buyer GSTIN is 29
    expect(taxTypeMismatch(interState({ buyerGstin: SUPPLIER }))).toEqual([]);
  });

  it('reports what was billed in the facts', () => {
    const inv = invoice({ cgstPaise: 0, sgstPaise: 0, igstPaise: 18_000 });
    expect(taxTypeMismatch(inv)[0]?.facts).toMatchObject({
      supplierState: '27',
      placeOfSupply: '27',
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 18_000,
    });
  });
});

describe('GST_RATE_INVALID', () => {
  it('knows the slabs either side of 22 Sep 2025', () => {
    expect(validRatesOn('2025-09-21')).toEqual([0, 500, 1200, 1800, 2800]);
    expect(validRatesOn('2025-09-22')).toEqual([0, 500, 1800, 4000]);
    expect(validRatesOn('2026-11-03')).toEqual([0, 500, 1800, 4000]);
  });

  const withRate = (rate: number, date: string) =>
    invoice({ invoiceDate: date, lines: [line({ gstRateBp: rate })] });

  it('12% and 28% are valid on 21 Sep 2025 and invalid from 22 Sep 2025', () => {
    for (const rate of [1200, 2800]) {
      expect(gstRateInvalid(withRate(rate, '2025-09-21'), null)).toEqual([]);
      expect(gstRateInvalid(withRate(rate, '2025-09-22'), null)).toHaveLength(1);
    }
  });

  it('40% is valid from 22 Sep 2025 and invalid before', () => {
    expect(gstRateInvalid(withRate(4000, '2025-09-22'), null)).toEqual([]);
    expect(gstRateInvalid(withRate(4000, '2025-09-21'), null)).toHaveLength(1);
  });

  it('0, 5 and 18 percent are valid on both sides', () => {
    for (const date of ['2025-09-21', '2025-09-22']) {
      for (const rate of [0, 500, 1800]) {
        expect(gstRateInvalid(withRate(rate, date), null)).toEqual([]);
      }
    }
  });

  it('flags only the bad line, as line:N, severity review', () => {
    const inv = invoice({
      lines: [line({ lineNo: 1 }), line({ lineNo: 2, gstRateBp: 2800 })],
    });
    const found = gstRateInvalid(inv, null);
    expect(found).toMatchObject([
      { code: 'GST_RATE_INVALID', subject: 'line:2', severity: 'review' },
    ]);
    expect(found[0]?.facts).toMatchObject({ rateBp: 2800, reason: 'SLAB' });
  });

  it('with a PO: fires when the rate differs from the PO line, even if the slab allows it', () => {
    const found = gstRateInvalid(invoice(), { 1: 500 });
    expect(found).toHaveLength(1);
    expect(found[0]?.facts).toMatchObject({ rateBp: 1800, poRateBp: 500, reason: 'PO_RATE' });
    // tax at the PO rate is 5000, the invoice charged 18000
    expect(found[0]?.amountAtRiskPaise).toBe(13_000);
  });

  it('with a PO: fires when the invoice rate is lower than the PO rate too', () => {
    const inv = invoice({ lines: [line({ gstRateBp: 500, taxPaise: 5_000 })] });
    const found = gstRateInvalid(inv, { 1: 1800 });
    expect(found[0]?.facts).toMatchObject({ rateBp: 500, poRateBp: 1800, reason: 'PO_RATE' });
    expect(found[0]?.amountAtRiskPaise).toBe(13_000); // tax at the PO rate is 18000, billed 5000
  });

  it('with a PO: does not fire when the rate equals the PO rate', () => {
    expect(gstRateInvalid(invoice(), { 1: 1800 })).toEqual([]);
  });

  it('confirmed rule: with no PO it still runs the slab check and skips the PO-rate comparison', () => {
    expect(gstRateInvalid(invoice(), null)).toEqual([]); // 18% is valid, nothing to compare
    expect(gstRateInvalid(withRate(1200, '2026-11-03'), null)).toHaveLength(1);
  });

  it('a line the PO does not list is not compared (that is UNMATCHED_LINE, not this)', () => {
    expect(gstRateInvalid(invoice(), { 7: 500 })).toEqual([]);
  });

  it('a slab failure with no PO rate puts the line tax at risk', () => {
    const e = gstRateInvalid(withRate(2800, '2026-11-03'), null)[0];
    expect(e?.amountAtRiskPaise).toBe(18_000);
  });

  it('a slab failure that also differs from the PO is one exception, measured at the PO rate', () => {
    const inv = invoice({ lines: [line({ gstRateBp: 2800, taxPaise: 28_000 })] });
    const found = gstRateInvalid(inv, { 1: 1800 });
    expect(found).toHaveLength(1);
    expect(found[0]?.amountAtRiskPaise).toBe(10_000);
  });
});

describe('TAX_MATH_ERROR', () => {
  it('does not fire for a correct invoice', () => {
    expect(taxMathError(invoice(), 100)).toEqual([]);
  });

  it('fires when the grand total is off by more than the tolerance, and reports the gap', () => {
    const e = taxMathError(invoice({ totalPaise: 118_000 + 101 }), 100)[0];
    expect(e).toMatchObject({ code: 'TAX_MATH_ERROR', subject: 'invoice', severity: 'block' });
    expect(e?.amountAtRiskPaise).toBe(101);
    expect(e?.facts).toMatchObject({ failedChecks: 'total' });
  });

  it('tolerance boundary: off by exactly ₹1 passes, ₹1.01 fires (both directions)', () => {
    expect(taxMathError(invoice({ totalPaise: 118_100 }), 100)).toEqual([]);
    expect(taxMathError(invoice({ totalPaise: 117_900 }), 100)).toEqual([]);
    expect(taxMathError(invoice({ totalPaise: 118_101 }), 100)).toHaveLength(1);
    expect(taxMathError(invoice({ totalPaise: 117_899 }), 100)).toHaveLength(1);
  });

  it('uses the policy tolerance, not a constant', () => {
    expect(taxMathError(invoice({ totalPaise: 118_300 }), 500)).toEqual([]);
    expect(taxMathError(invoice({ totalPaise: 118_300 }), 100)).toHaveLength(1);
  });

  it('fires when qty x price disagrees with the line taxable', () => {
    const inv = invoice({ lines: [line({ taxablePaise: 100_500 })], taxablePaise: 100_500 });
    expect(taxMathError(inv, 100)[0]?.facts.failedChecks).toContain('line_taxable:1');
  });

  it('fires when the line taxables do not sum to the header taxable', () => {
    const inv = invoice({ taxablePaise: 101_000, totalPaise: 119_000 });
    expect(taxMathError(inv, 100)[0]?.facts.failedChecks).toContain('taxable_sum');
  });

  it('fires when taxable x rate disagrees with the line tax', () => {
    const inv = invoice({ lines: [line({ taxPaise: 19_000 })] });
    expect(taxMathError(inv, 100)[0]?.facts.failedChecks).toContain('line_tax:1');
  });

  it('fires when CGST and SGST differ, on the header and on a line', () => {
    const header = invoice({ cgstPaise: 9_500, sgstPaise: 8_500 });
    expect(taxMathError(header, 100)[0]?.facts.failedChecks).toContain('cgst_sgst');
    const ln = invoice({ lines: [line({ cgstPaise: 9_500, sgstPaise: 8_500 })] });
    expect(taxMathError(ln, 100)[0]?.facts.failedChecks).toContain('cgst_sgst:1');
  });

  it('a one-paisa CGST/SGST split on an odd tax amount is not an error', () => {
    const inv = invoice({
      cgstPaise: 9_001,
      sgstPaise: 9_000,
      totalPaise: 118_001,
      lines: [line({ taxPaise: 18_001, cgstPaise: 9_001, sgstPaise: 9_000 })],
    });
    expect(taxMathError(inv, 100)).toEqual([]);
  });

  it('is one exception per invoice, with the largest gap at risk and every failed check named', () => {
    const inv = invoice({ taxablePaise: 101_000, totalPaise: 125_000 });
    const found = taxMathError(inv, 100);
    expect(found).toHaveLength(1);
    expect(String(found[0]?.facts.failedChecks).split(',').length).toBeGreaterThan(1);
    expect(found[0]?.amountAtRiskPaise).toBe(6_000); // total is off by 6000, the taxable sum by 1000
  });

  it('IGST invoices skip the CGST/SGST comparison', () => {
    expect(taxMathError(interState(), 100)).toEqual([]);
  });

  it('does not overflow on large quantities and prices (exact integer arithmetic)', () => {
    // 999,999,999 x 999,999,999 / 1000 = 999999998000000.001, which rounds to 999999998000000
    const exact = line({
      qtyMilli: 999_999_999,
      unitPricePaise: 999_999_999,
      taxablePaise: 999_999_998_000_000,
      taxPaise: 0,
      gstRateBp: 0,
    });
    const inv = invoice({
      taxablePaise: 999_999_998_000_000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 999_999_998_000_000,
      lines: [{ ...exact, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 }],
    });
    expect(taxMathError(inv, 100)).toEqual([]);
  });
});

describe('TAX_MATH_ERROR with unverified totals (suppression)', () => {
  const skip = (
    ...t: Array<'taxableTotal' | 'cgstTotal' | 'sgstTotal' | 'igstTotal' | 'grandTotal'>
  ) => new Set(t);
  it('fires on a wrong total when the total is verified', () => {
    expect(taxMathError(invoice({ totalPaise: 0 }), 100, skip())).toHaveLength(1);
  });
  it('does not fire the total check when the grand total is unverified', () => {
    expect(taxMathError(invoice({ totalPaise: 0 }), 100, skip('grandTotal'))).toEqual([]);
  });
  it('an unverified taxable total skips taxable_sum and total, not the line checks', () => {
    const bad = invoice({ taxablePaise: 5 });
    expect(taxMathError(bad, 100, skip('taxableTotal'))).toEqual([]);
    const lineBad = invoice({ taxablePaise: 5, lines: [line({ taxablePaise: 7 })] });
    expect(taxMathError(lineBad, 100, skip('taxableTotal'))[0]?.facts.failedChecks).toContain(
      'line_taxable:1',
    );
  });
  it('an unverified cgst or sgst total skips the header cgst_sgst and total checks', () => {
    expect(taxMathError(invoice({ cgstPaise: 1 }), 100, skip('cgstTotal'))).toEqual([]);
    expect(taxMathError(invoice({ sgstPaise: 1 }), 100, skip('sgstTotal'))).toEqual([]);
    expect(taxMathError(invoice({ cgstPaise: 1 }), 100, skip())).toHaveLength(1);
  });
  it('still reports other failed checks next to a skipped one', () => {
    const inv = invoice({ totalPaise: 0, lines: [line({ taxablePaise: 7 })] });
    expect(taxMathError(inv, 100, skip('grandTotal'))[0]?.facts.failedChecks).toContain(
      'line_taxable:1',
    );
  });
});
