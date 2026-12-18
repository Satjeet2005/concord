import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulDivRoundHalfUp } from '../../src/money';
import { gstRateFromTotals, impliedSingleRate } from '../../src/rules/implied-rate';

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
    });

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

  it('does not run without a PO or when any line has no matched PO line', () => {
    expect(run(999_999, { poRatesBp: null })).toEqual([]);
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
