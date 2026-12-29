/**
 * GST rates for invoices that print no rate per line (the `tally` layout prints only invoice-level
 * Output CGST/SGST/IGST). Two paths, both pure (decision 0026):
 *
 * 1. `impliedSingleRate`: if the printed tax total over the taxable total equals exactly one valid
 *    slab on the invoice date (within the rounding tolerance), that slab is every line's rate.
 * 2. `gstRateFromTotals`: when no single slab fits and the lines matched a PO, expected tax is the
 *    sum of line taxable x PO-line rate; if it differs from the printed tax by more than the
 *    tolerance, one invoice-level GST_RATE_INVALID.
 */
import { mulDivRoundHalfUp } from '../money';
import { gstRateInvalid, validRatesOn } from './gst';
import { type NormInvoice, type RuleException, totalGstPaise } from './types';

export interface ImpliedRateInput {
  /** ISO date; picks the slab set. */
  readonly invoiceDate: string;
  /** Sum of the line taxable values, paise. */
  readonly taxablePaise: number;
  /** The printed invoice-level tax (CGST + SGST + IGST), paise. */
  readonly taxPaise: number;
  /** Rounding tolerance in paise (`taxRoundingPaise` from the policy, never a constant here). */
  readonly tolerancePaise: number;
}

/** The one valid slab (basis points) the printed tax matches, or null if none or more than one does. */
export function impliedSingleRate(i: ImpliedRateInput): number | null {
  if (i.taxablePaise <= 0) return null;
  const fits = validRatesOn(i.invoiceDate).filter(
    (r) => Math.abs(mulDivRoundHalfUp(i.taxablePaise, r, 10_000) - i.taxPaise) <= i.tolerancePaise,
  );
  return fits.length === 1 ? (fits[0] ?? null) : null;
}

export interface RateFromTotalsInput {
  readonly invoiceDate: string;
  readonly lines: ReadonlyArray<{ readonly lineNo: number; readonly taxablePaise: number }>;
  readonly printedTaxPaise: number;
  /** Invoice line number to the rate of the PO line it matched; null with no PO. */
  readonly poRatesBp: Readonly<Record<number, number>> | null;
  readonly tolerancePaise: number;
  /**
   * Every printed CGST, SGST and IGST total is a whole number of rupees: the vendor rounds its tax to
   * the rupee, so the no-PO search keeps the full tolerance (T-35). Absent means paise precision.
   */
  readonly wholeRupeeTax?: boolean;
}

export interface RateFromTotalsResult {
  readonly exceptions: RuleException[];
  /** Why the check could not run, when it could not (recorded, nothing fires). */
  readonly notEvaluated?: string;
}

/** The no-PO check enumerates slab assignments in two halves: 5 slabs and up to 10 lines is 3,125 sums a half. */
export const MAX_LINES_NO_PO_CHECK = 10;
export const NOT_EVALUATED_TOO_MANY_LINES = 'rate check not evaluated (too many lines)';

/**
 * How close a slab mix has to come to the printed tax to count as explaining it. Each line rounds
 * half-up (at most half a paise off) and the CGST/SGST split adds at most a paise, so a vendor that
 * prints paise is explained within one paise a line. The policy's `taxRoundingPaise` (Rs 1) is far
 * wider for a many-line invoice and let a coincidental mix hide a stale 28% (c_0023, T-26b). A vendor
 * that rounds tax to the rupee keeps the full policy tolerance. Never wider than the policy value.
 */
function noPoSearchTolerance(i: RateFromTotalsInput): number {
  return i.wholeRupeeTax === true ? i.tolerancePaise : Math.min(i.tolerancePaise, i.lines.length);
}

/** Every tax total the slabs can give for these lines (each line at one slab, rounded per line). */
function achievable(taxable: readonly number[], rates: readonly number[]): number[] {
  let sums = new Set<number>([0]);
  for (const t of taxable) {
    const next = new Set<number>();
    for (const s of sums) for (const r of rates) next.add(s + mulDivRoundHalfUp(t, r, 10_000));
    sums = next;
  }
  return [...sums];
}

/** The achievable total nearest `target` (meet in the middle: two halves, binary search). */
function closestAchievable(
  taxable: readonly number[],
  rates: readonly number[],
  target: number,
): number {
  const mid = Math.ceil(taxable.length / 2);
  const left = achievable(taxable.slice(0, mid), rates);
  const right = achievable(taxable.slice(mid), rates).sort((a, b) => a - b);
  let best = Number.POSITIVE_INFINITY;
  let bestSum = 0;
  for (const a of left) {
    const want = target - a;
    let lo = 0;
    let hi = right.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((right[m] as number) < want) lo = m + 1;
      else hi = m;
    }
    for (const k of [lo - 1, lo]) {
      const b = right[k];
      if (b === undefined) continue;
      const d = Math.abs(a + b - target);
      if (d < best) [best, bestSum] = [d, a + b];
    }
  }
  return bestSum;
}

/**
 * Checks an invoice that prints no rate per line against its printed tax total. Does nothing when
 * one valid slab already explains the tax (path 1 gives the lines that rate).
 *
 * With a PO (path 2): needs every line matched to a PO line; expected tax is the sum of line
 * taxable x PO-line rate, and a difference above the tolerance is one `GST_RATE_INVALID`.
 *
 * With no PO (path 3, decision 0026): fires when no assignment of valid slabs to the lines
 * reproduces the printed tax within the tolerance; amount at risk is the gap to the closest tax the
 * slabs can give. Only for up to 10 lines: above that it records "not evaluated" and does not fire.
 */
export function gstRateFromTotals(i: RateFromTotalsInput): RateFromTotalsResult {
  const none: RateFromTotalsResult = { exceptions: [] };
  if (i.lines.length === 0) return none;
  const taxable = i.lines.map((l) => l.taxablePaise);
  const total = taxable.reduce((n, x) => n + x, 0);
  const single = impliedSingleRate({
    invoiceDate: i.invoiceDate,
    taxablePaise: total,
    taxPaise: i.printedTaxPaise,
    tolerancePaise: i.tolerancePaise,
  });
  if (single !== null) return none;

  if (i.poRatesBp === null) {
    if (i.lines.length > MAX_LINES_NO_PO_CHECK) {
      return { exceptions: [], notEvaluated: NOT_EVALUATED_TOO_MANY_LINES };
    }
    const rates = validRatesOn(i.invoiceDate);
    const closest = closestAchievable(taxable, rates, i.printedTaxPaise);
    const gap = Math.abs(closest - i.printedTaxPaise);
    if (gap <= noPoSearchTolerance(i)) return none;
    return {
      exceptions: [
        {
          code: 'GST_RATE_INVALID',
          subject: 'invoice',
          severity: 'review',
          facts: {
            reason: 'NO_SLAB_COMBINATION',
            invoiceDate: i.invoiceDate,
            printedTaxPaise: i.printedTaxPaise,
            closestTaxPaise: closest,
            linesChecked: i.lines.length,
            validRatesBp: rates.join(','),
            derivation:
              'no assignment of valid slabs to the lines gives the printed tax; closest tax the slabs can give is closestTaxPaise',
          },
          amountAtRiskPaise: gap,
        },
      ],
    };
  }

  const rates = i.lines.map((l) => i.poRatesBp?.[l.lineNo]);
  if (rates.some((r) => r === undefined)) return none;
  let expected = 0;
  const parts: string[] = [];
  i.lines.forEach((l, k) => {
    const r = rates[k] as number;
    expected += mulDivRoundHalfUp(l.taxablePaise, r, 10_000);
    parts.push(`${l.lineNo}:${l.taxablePaise}@${r}`);
  });
  const difference = Math.abs(expected - i.printedTaxPaise);
  if (difference <= i.tolerancePaise) return none;
  return {
    exceptions: [
      {
        code: 'GST_RATE_INVALID',
        subject: 'invoice',
        severity: 'review',
        facts: {
          reason: 'TAX_TOTAL',
          invoiceDate: i.invoiceDate,
          expectedTaxPaise: expected,
          printedTaxPaise: i.printedTaxPaise,
          differencePaise: difference,
          derivation: `no single valid slab fits the printed tax; expected = sum of line taxable paise @ PO-line rate bp: ${parts.join(' + ')}`,
        },
        amountAtRiskPaise: difference,
      },
    ],
  };
}

/**
 * The rate rules for one invoice. With rates printed per line: the line-level slab and PO-rate
 * checks. Without (the tally layout): path 1 gives every line the one slab the tax total implies
 * and the line-level checks run on it; otherwise `gstRateFromTotals` checks the total at invoice
 * level. `ratesPrinted` says which; the tolerance is the policy's `taxRoundingPaise`.
 */
export function gstRateChecks(
  inv: NormInvoice,
  poRatesBp: Readonly<Record<number, number>> | null,
  opts: { ratesPrinted: boolean; tolerancePaise: number },
): RateFromTotalsResult {
  if (opts.ratesPrinted) return { exceptions: gstRateInvalid(inv, poRatesBp) };
  const slab = impliedSingleRate({
    invoiceDate: inv.invoiceDate,
    taxablePaise: inv.lines.reduce((n, l) => n + l.taxablePaise, 0),
    taxPaise: totalGstPaise(inv),
    tolerancePaise: opts.tolerancePaise,
  });
  if (slab !== null) {
    const lines = inv.lines.map((l) => ({ ...l, gstRateBp: slab }));
    return { exceptions: gstRateInvalid({ ...inv, lines }, poRatesBp) };
  }
  return gstRateFromTotals({
    invoiceDate: inv.invoiceDate,
    lines: inv.lines,
    printedTaxPaise: totalGstPaise(inv),
    poRatesBp,
    tolerancePaise: opts.tolerancePaise,
    wholeRupeeTax: [inv.cgstPaise, inv.sgstPaise, inv.igstPaise].every((x) => x % 100 === 0),
  });
}
