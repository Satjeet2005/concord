import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulDivRoundHalfUp } from '../../src/money';
import { gstRateChecks, gstRateFromTotals, impliedSingleRate } from '../../src/rules/implied-rate';
import type { NormInvoice } from '../../src/rules/types';

const TOL = 100; // taxRoundingPaise (AP-5.1): Rs 1
const after = '2026-10-01';

describe('impliedSingleRate (path 1)', () => {
  const rate = (taxable: number, tax: number, date = after) =>
    impliedSingleRate({
      invoiceDate: date,
      taxablePaise: taxable,
      taxPaise: tax,
      tolerancePaise: TOL,
    });

  it('finds the one valid slab the printed tax matches exactly', () => {
    expect(rate(1_000_000, 180_000)).toBe(1800);
    expect(rate(1_000_000, 400_000)).toBe(4000);
    expect(rate(1_000_000, 50_000)).toBe(500);
    expect(rate(1_000_000, 0)).toBe(0);
  });

  it('accepts a difference of exactly Rs 1 and rejects Rs 1.01', () => {
    expect(rate(1_000_000, 180_100)).toBe(1800);
    expect(rate(1_000_000, 179_900)).toBe(1800);
    expect(rate(1_000_000, 180_101)).toBeNull();
    expect(rate(1_000_000, 179_899)).toBeNull();
  });

  it('returns null for a multi-rate invoice whose blended rate is not a slab', () => {
    // 500,000 at 18% and 500,000 at 40%: 29% blended
    expect(rate(1_000_000, 90_000 + 200_000)).toBeNull();
  });

  it('uses the slabs valid on the invoice date: 12% fits before 22 Sep 2025, not on or after', () => {
    expect(rate(1_000_000, 120_000, '2025-09-21')).toBe(1200);
    expect(rate(1_000_000, 120_000, '2025-09-22')).toBeNull();
    expect(rate(1_000_000, 280_000, '2025-09-21')).toBe(2800);
    expect(rate(1_000_000, 280_000, '2025-09-22')).toBeNull();
    expect(rate(1_000_000, 400_000, '2025-09-21')).toBeNull();
    expect(rate(1_000_000, 400_000, '2025-09-22')).toBe(4000);
  });

  it('is ambiguous, so null, when two slabs both fit inside the rounding tolerance', () => {
    // taxable Rs 10: 0% = 0 paise and 5% = 50 paise are both within Rs 1 of 25 paise
    expect(rate(1_000, 25)).toBeNull();
  });

  it('is null with nothing taxable', () => {
    expect(rate(0, 0)).toBeNull();
  });

  it('property: tax computed at any valid slab (with up to 50 paise of rounding noise) gives back that slab', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1_000_000, max: 900_000_000 }),
        fc.constantFrom(0, 500, 1800, 4000),
        fc.integer({ min: -50, max: 50 }),
        (taxable, bp, noise) => {
          const tax = Math.max(0, mulDivRoundHalfUp(taxable, bp, 10_000) + noise);
          expect(rate(taxable, tax)).toBe(bp);
        },
      ),
    );
  });
});

describe('gstRateFromTotals (path 2)', () => {
  const lines = [
    { lineNo: 1, taxablePaise: 500_000 },
    { lineNo: 2, taxablePaise: 500_000 },
  ];
  const po = { 1: 1800, 2: 4000 }; // expected tax 90,000 + 200,000 = 290,000
  const run = (printed: number, over: Partial<Parameters<typeof gstRateFromTotals>[0]> = {}) =>
    gstRateFromTotals({
      invoiceDate: after,
      lines,
      printedTaxPaise: printed,
      poRatesBp: po,
      tolerancePaise: TOL,
      ...over,
    }).exceptions;

  it('does not fire when the printed tax equals taxable x PO rate over the lines', () => {
    expect(run(290_000)).toEqual([]);
  });

  it('fires one invoice-level exception above Rs 1 of difference, with expected, printed and the derivation', () => {
    const [e, ...rest] = run(290_101);
    expect(rest).toEqual([]);
    expect(e).toMatchObject({
      code: 'GST_RATE_INVALID',
      subject: 'invoice',
      severity: 'review',
      amountAtRiskPaise: 101,
      facts: {
        expectedTaxPaise: 290_000,
        printedTaxPaise: 290_101,
        differencePaise: 101,
        invoiceDate: after,
      },
    });
    expect(String(e?.facts.derivation)).toContain('1:500000@1800');
    expect(String(e?.facts.derivation)).toContain('2:500000@4000');
  });

  it('does not fire at exactly Rs 1 of difference, either side', () => {
    expect(run(290_100)).toEqual([]);
    expect(run(289_900)).toEqual([]);
    expect(run(289_899)).toHaveLength(1);
  });

  it('fires when a line was billed at a stale rate (28% instead of the PO 18%)', () => {
    const e = run(500_000 * 0.28 + 500_000 * 0.4, { poRatesBp: { 1: 1800, 2: 4000 } });
    expect(e).toHaveLength(1);
    expect(e[0]?.facts.differencePaise).toBe(50_000);
  });

  it('does not run with a PO when any line has no matched PO line', () => {
    expect(run(999_999, { poRatesBp: { 1: 1800 } })).toEqual([]);
  });

  it('does not run when one valid slab already explains the printed tax (path 1 owns that case)', () => {
    // all 18%: 180,000 is one valid slab, even though the PO says 18% and 40%
    expect(run(180_000)).toEqual([]);
  });

  it('does not run with no lines', () => {
    expect(run(100, { lines: [], poRatesBp: {} })).toEqual([]);
  });
});

describe('gstRateFromTotals with no PO (path 3)', () => {
  const run = (
    lines: Array<{ lineNo: number; taxablePaise: number }>,
    printed: number,
    date = after,
    wholeRupeeTax = false,
  ) =>
    gstRateFromTotals({
      invoiceDate: date,
      lines,
      printedTaxPaise: printed,
      poRatesBp: null,
      tolerancePaise: TOL,
      wholeRupeeTax,
    });
  const two = [
    { lineNo: 1, taxablePaise: 567_800 },
    { lineNo: 2, taxablePaise: 850_000 },
  ];
  const at = (rates: number[], ls = two) =>
    ls.reduce((n, l, i) => n + mulDivRoundHalfUp(l.taxablePaise, rates[i] ?? 0, 10_000), 0);

  it('fires one invoice-level exception when no assignment of valid slabs gives the printed tax', () => {
    // one line billed at a stale 28% (invalid after 22 Sep 2025) and one at 18%
    const printed = at([2800, 1800]);
    const { exceptions, notEvaluated } = run(two, printed);
    expect(notEvaluated).toBeUndefined();
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0]).toMatchObject({
      code: 'GST_RATE_INVALID',
      subject: 'invoice',
      severity: 'review',
      facts: {
        reason: 'NO_SLAB_COMBINATION',
        printedTaxPaise: printed,
        linesChecked: 2,
        validRatesBp: '0,500,1800,4000',
        invoiceDate: after,
      },
    });
    // the closest tax any valid slabs could give is at 18%/18%, 40%/18% ...: the gap is the amount at risk
    const closest = exceptions[0]?.facts.closestTaxPaise as number;
    expect(Math.abs(closest - printed)).toBe(exceptions[0]?.amountAtRiskPaise);
    expect(exceptions[0]?.amountAtRiskPaise).toBeGreaterThan(TOL);
  });

  it('is quiet when some assignment of valid slabs explains the printed tax (a genuine multi-rate invoice)', () => {
    expect(run(two, at([1800, 4000])).exceptions).toEqual([]);
    expect(run(two, at([0, 500])).exceptions).toEqual([]);
  });

  it('is quiet when one valid slab explains it (path 1 owns that)', () => {
    expect(run(two, at([1800, 1800])).exceptions).toEqual([]);
  });

  it('uses the slab set of the invoice date: 28% is fine before 22 Sep 2025', () => {
    expect(run(two, at([2800, 1800]), '2025-09-21').exceptions).toEqual([]);
    expect(run(two, at([2800, 1800]), '2025-09-22').exceptions).toHaveLength(1);
  });

  // Two lines of Rs 5,000 each. Per-line tax at the slabs 0/5/18/40%: 0, 25,000, 90,000, 200,000, so
  // the achievable totals are 0, 25,000, 50,000, 90,000, 115,000, 180,000, 200,000, 225,000, 290,000, 400,000.
  const pair = [
    { lineNo: 1, taxablePaise: 500_000 },
    { lineNo: 2, taxablePaise: 500_000 },
  ];

  it('tolerates Rs 1 around the closest achievable tax, above and below, and no more', () => {
    // a vendor that rounds tax to the rupee keeps the policy tolerance (T-35)
    expect(run(pair, 115_100, after, true).exceptions).toEqual([]);
    expect(run(pair, 115_101, after, true).exceptions).toHaveLength(1);
    expect(run(pair, 289_900, after, true).exceptions).toEqual([]);
    expect(run(pair, 289_899, after, true).exceptions).toHaveLength(1);
    // at paise precision the bound is one paise a line: 2 lines, so 2 paise
    expect(run(pair, 115_002).exceptions).toEqual([]);
    expect(run(pair, 115_003).exceptions).toHaveLength(1);
    expect(run(pair, 289_998).exceptions).toEqual([]);
    expect(run(pair, 289_997).exceptions).toHaveLength(1);
  });

  it('puts the gap to the closest achievable tax at risk, and says which tax that is', () => {
    // 160,000 is 20,000 below 18%+18% = 180,000 and 45,000 above 115,000
    const e = run(pair, 160_000).exceptions[0];
    expect(e?.amountAtRiskPaise).toBe(20_000);
    expect(e?.facts.closestTaxPaise).toBe(180_000);
    expect(e?.facts.printedTaxPaise).toBe(160_000);
  });

  it('records "not evaluated" above 10 lines and does not fire; exactly 10 lines are evaluated', () => {
    const ls = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ lineNo: i + 1, taxablePaise: 100_003 + i }));
    const bad = 1_234_567; // no combination of valid slabs gives this
    const ten = run(ls(10), bad);
    expect(ten.notEvaluated).toBeUndefined();
    expect(ten.exceptions).toHaveLength(1);
    const eleven = run(ls(11), bad);
    expect(eleven.exceptions).toEqual([]);
    expect(eleven.notEvaluated).toBe('rate check not evaluated (too many lines)');
  });

  it('returns quickly and without firing for a 40-line invoice', () => {
    const ls = Array.from({ length: 40 }, (_, i) => ({
      lineNo: i + 1,
      taxablePaise: 100_000 + 7 * i,
    }));
    const t0 = Date.now();
    const r = run(ls, 987_654);
    expect(Date.now() - t0).toBeLessThan(50);
    expect(r.exceptions).toEqual([]);
    expect(r.notEvaluated).toBe('rate check not evaluated (too many lines)');
  });

  it('evaluates a 10-line invoice fast, with the five pre-reform slabs too', () => {
    const ls = Array.from({ length: 10 }, (_, i) => ({
      lineNo: i + 1,
      taxablePaise: 100_000 + 13 * i,
    }));
    const t0 = Date.now();
    run(ls, 777_777, '2025-01-01');
    run(ls, 777_777, after);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('does nothing with no lines, and does not run when a PO is given but a line is unmatched', () => {
    expect(run([], 123).exceptions).toEqual([]);
    const withPo = gstRateFromTotals({
      invoiceDate: after,
      lines: two,
      printedTaxPaise: 1,
      poRatesBp: { 1: 1800 },
      tolerancePaise: TOL,
    });
    expect(withPo.exceptions).toEqual([]);
    expect(withPo.notEvaluated).toBeUndefined();
  });

  it('property: tax built from any valid slabs per line (with up to Rs 0.50 of rupee-rounding noise, whole-rupee vendor) never fires', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            taxablePaise: fc.integer({ min: 1_000, max: 50_000_000 }),
            bp: fc.constantFrom(0, 500, 1800, 4000),
          }),
          { minLength: 1, maxLength: 10 },
        ),
        fc.integer({ min: -50, max: 50 }),
        (rows, noise) => {
          const ls = rows.map((r, i) => ({ lineNo: i + 1, taxablePaise: r.taxablePaise }));
          const tax = Math.max(
            0,
            rows.reduce((n, r) => n + mulDivRoundHalfUp(r.taxablePaise, r.bp, 10_000), 0) + noise,
          );
          expect(run(ls, tax, after, true).exceptions).toEqual([]);
        },
      ),
    );
  });
});

describe('gstRateChecks: the rate rules for an invoice, whether or not it prints a rate per line', () => {
  const inv = (rates: number[], taxable: number[], date = after): NormInvoice => {
    const lines = taxable.map((tx, i) => ({
      lineNo: i + 1,
      qtyMilli: 1000,
      unitPricePaise: tx,
      taxablePaise: tx,
      gstRateBp: rates[i] ?? 0,
      taxPaise: mulDivRoundHalfUp(tx, rates[i] ?? 0, 10_000),
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: mulDivRoundHalfUp(tx, rates[i] ?? 0, 10_000),
    }));
    const tax = lines.reduce((n, l) => n + l.taxPaise, 0);
    return {
      invoiceDate: date,
      supplierGstin: '27AAAAA0000A1Z5',
      buyerGstin: null,
      placeOfSupply: '29',
      taxablePaise: taxable.reduce((n, x) => n + x, 0),
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: tax,
      totalPaise: 0,
      lines,
    };
  };
  const check = (i: NormInvoice, po: Record<number, number> | null, ratesPrinted: boolean) =>
    gstRateChecks(i, po, { ratesPrinted, tolerancePaise: TOL });
  const codes = (r: ReturnType<typeof check>) => r.exceptions.map((e) => `${e.code}|${e.subject}`);

  it('with printed rates behaves as the line-level rule: a stale rate is reported on its line', () => {
    const i = inv([2800, 1800], [500_000, 500_000]);
    expect(codes(check(i, null, true))).toEqual(['GST_RATE_INVALID|line:1']);
    expect(codes(check(i, { 1: 1800, 2: 1800 }, true))).toEqual(['GST_RATE_INVALID|line:1']);
  });

  it('without printed rates, one implied slab is every line rate and the line rules run on it', () => {
    const i = inv([1800, 1800], [500_000, 500_000]);
    expect(check(i, { 1: 1800, 2: 1800 }, false).exceptions).toEqual([]);
    // the PO says 5% on line 2: the implied 18% differs from it, reported on that line
    expect(codes(check(i, { 1: 1800, 2: 500 }, false))).toEqual(['GST_RATE_INVALID|line:2']);
    // no PO: valid slab, nothing to compare
    expect(check(i, null, false).exceptions).toEqual([]);
  });

  it('ignores whatever rate the lines carry when none was printed: the implied slab replaces it', () => {
    // the lines say 28% (a placeholder), the tax total says 18%, the PO says 18%
    const i = inv([1800, 1800], [500_000, 500_000]);
    const junk = { ...i, lines: i.lines.map((l) => ({ ...l, gstRateBp: 2800 })) };
    expect(check(junk, { 1: 1800, 2: 1800 }, false).exceptions).toEqual([]);
    // printed rates would be taken at face value
    expect(codes(check(junk, { 1: 1800, 2: 1800 }, true))).toEqual([
      'GST_RATE_INVALID|line:1',
      'GST_RATE_INVALID|line:2',
    ]);
  });

  it('without printed rates and no single slab, the stale rate is found at invoice level (PO or not)', () => {
    const i = inv([2800, 1800], [500_000, 500_000]);
    expect(codes(check(i, { 1: 1800, 2: 1800 }, false))).toEqual(['GST_RATE_INVALID|invoice']);
    expect(codes(check(i, null, false))).toEqual(['GST_RATE_INVALID|invoice']);
  });

  it('without printed rates, a genuine multi-rate invoice is quiet with its PO and with none', () => {
    const i = inv([1800, 4000], [500_000, 500_000]);
    expect(check(i, { 1: 1800, 2: 4000 }, false).exceptions).toEqual([]);
    expect(check(i, null, false).exceptions).toEqual([]);
  });

  it('passes the "not evaluated" note through for a no-PO invoice over 10 lines', () => {
    const many = inv(
      Array(11).fill(1800),
      Array.from({ length: 11 }, (_, k) => 100_000 + k),
    );
    const mixed = { ...many, igstPaise: 1_234_567 }; // a tax total no slab explains
    const r = check(mixed, null, false);
    expect(r.exceptions).toEqual([]);
    expect(r.notEvaluated).toBe('rate check not evaluated (too many lines)');
  });
});

describe('gstRateChecks with no PO: the combination search bound is one paise a line (decision 0026, T-35)', () => {
  // c_0023 of the fresh test split (T-26b): line 2 billed at a stale 28%, the others at 18%. Printed tax
  // 11,798,384; the slabs 0/5/18/40 give 11,798,360 at (0,40,18,40,5,0,0,0)%, 24 paise away: inside the
  // old Rs 1 tolerance by coincidence, outside one paise a line (8).
  const c0023 = [118_900, 22_906_400, 8_892_000, 600, 20_700_000, 77_000, 40_500, 85_400];
  const c0023Rates = [1800, 2800, 1800, 1800, 1800, 1800, 1800, 1800];
  const half = (t: number, r: number) => mulDivRoundHalfUp(t, r, 10_000);
  const tally = (taxable: number[], rates: number[], cgst: number, sgst: number): NormInvoice => ({
    invoiceDate: '2026-09-08',
    supplierGstin: '29HMJCG8586I1ZV',
    buyerGstin: '29AAFCV9134M1ZM',
    placeOfSupply: '29',
    taxablePaise: taxable.reduce((n, x) => n + x, 0),
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: 0,
    totalPaise: 0,
    lines: taxable.map((tx, i) => ({
      lineNo: i + 1,
      qtyMilli: 1000,
      unitPricePaise: tx,
      taxablePaise: tx,
      gstRateBp: rates[i] ?? 0,
      taxPaise: half(tx, rates[i] ?? 0),
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
    })),
  });
  const run = (i: NormInvoice) =>
    gstRateChecks(i, null, { ratesPrinted: false, tolerancePaise: TOL });

  it('fires on the c_0023 shape (a stale 28% that a coincidental slab mix would otherwise hide)', () => {
    const r = run(tally(c0023, c0023Rates, 5_899_192, 5_899_192));
    expect(r.exceptions).toHaveLength(1);
    expect(r.exceptions[0]).toMatchObject({
      code: 'GST_RATE_INVALID',
      facts: { reason: 'NO_SLAB_COMBINATION', printedTaxPaise: 11_798_384 },
    });
    expect(r.exceptions[0]?.amountAtRiskPaise).toBe(24);
  });

  it('is quiet on a clean multi-rate tally invoice at paise precision', () => {
    const rates = [1800, 4000, 1800, 4000, 1800, 1800, 4000, 1800];
    const taxable = [
      1_234_567, 8_765_431, 3_456_789, 987_654, 2_345_679, 7_654_321, 456_789, 1_098_765,
    ];
    const tax = taxable.reduce((n, t, i) => n + half(t, rates[i] ?? 0), 0);
    expect(run(tally(taxable, rates, tax / 2, tax / 2)).exceptions).toEqual([]);
  });

  it('keeps the Rs 1 tolerance when the vendor prints whole rupees (every printed total a multiple of 100 paise)', () => {
    const rates = [1800, 4000, 1800, 4000, 1800, 1800, 4000, 1800];
    const taxable = [
      1_234_567, 8_765_431, 3_456_789, 987_654, 2_345_679, 7_654_321, 456_789, 1_098_765,
    ];
    const exact = taxable.reduce((n, t, i) => n + half(t, rates[i] ?? 0), 0); // 6,926,172
    const cgst = Math.round(exact / 2 / 100) * 100;
    expect(Math.abs(exact - 2 * cgst)).toBeGreaterThan(taxable.length); // outside one paise a line
    expect(Math.abs(exact - 2 * cgst)).toBeLessThanOrEqual(TOL);
    expect(run(tally(taxable, rates, cgst, cgst)).exceptions).toEqual([]);
    // the same gap printed at paise precision is not a whole-rupee vendor, so it fires
    expect(run(tally(taxable, rates, cgst + 1, cgst - 1)).exceptions).toHaveLength(1);
  });

  it('never fires on a random valid-slab invoice with per-line half-up rounding (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            taxable: fc.integer({ min: 1, max: 500_000_000 }),
            rate: fc.constantFrom(0, 500, 1800, 4000),
          }),
          { minLength: 1, maxLength: 10 },
        ),
        (rows) => {
          const taxable = rows.map((r) => r.taxable);
          const rates = rows.map((r) => r.rate);
          const tax = taxable.reduce((n, t, i) => n + half(t, rates[i] ?? 0), 0);
          const cgst = Math.floor(tax / 2);
          return run(tally(taxable, rates, cgst, tax - cgst)).exceptions.length === 0;
        },
      ),
    );
  });
});
