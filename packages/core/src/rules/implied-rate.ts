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
import { validRatesOn } from './gst';
import type { RuleException } from './types';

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
}

/**
 * Path 2. Does not run (returns nothing) with no PO, when any line has no matched PO line, or when
 * one valid slab already explains the printed tax (path 1 gives the lines that rate and the
 * line-level rules compare it with the PO).
 */
export function gstRateFromTotals(i: RateFromTotalsInput): RuleException[] {
  if (i.poRatesBp === null || i.lines.length === 0) return [];
  const rates = i.lines.map((l) => i.poRatesBp?.[l.lineNo]);
  if (rates.some((r) => r === undefined)) return [];
  const taxable = i.lines.reduce((n, l) => n + l.taxablePaise, 0);
  if (
    impliedSingleRate({
      invoiceDate: i.invoiceDate,
      taxablePaise: taxable,
      taxPaise: i.printedTaxPaise,
      tolerancePaise: i.tolerancePaise,
    }) !== null
  ) {
    return [];
  }
  let expected = 0;
  const parts: string[] = [];
  i.lines.forEach((l, k) => {
    const r = rates[k] as number;
    expected += mulDivRoundHalfUp(l.taxablePaise, r, 10_000);
    parts.push(`${l.lineNo}:${l.taxablePaise}@${r}`);
  });
  const difference = Math.abs(expected - i.printedTaxPaise);
  if (difference <= i.tolerancePaise) return [];
  return [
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
  ];
}
