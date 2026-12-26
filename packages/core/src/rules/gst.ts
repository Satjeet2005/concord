/** GSTIN, tax type, rate validity and tax math rules (PRD Exception catalogue). Pure functions. */
import { checkGstin } from '../gstin';
import { mulDivRoundHalfUp } from '../money';
import { type NormInvoice, type RuleException, totalGstPaise } from './types';

export function gstinInvalid(inv: NormInvoice): RuleException[] {
  const checks: Array<[string, string | null]> = [
    ['field:supplier_gstin', inv.supplierGstin],
    ['field:buyer_gstin', inv.buyerGstin],
  ];
  const found: RuleException[] = [];
  for (const [subject, gstin] of checks) {
    if (gstin === null || gstin === '') continue;
    const result = checkGstin(gstin);
    if (!result.valid) {
      found.push({
        code: 'GSTIN_INVALID',
        subject,
        severity: 'block',
        facts: { gstin, reason: result.reason },
        amountAtRiskPaise: totalGstPaise(inv),
      });
    }
  }
  return found;
}

export function taxTypeMismatch(inv: NormInvoice): RuleException[] {
  const lineTax = inv.lines.reduce((n, l) => n + l.taxPaise, 0);
  const headerTax = inv.cgstPaise + inv.sgstPaise + inv.igstPaise;
  if (lineTax === 0 && headerTax === 0) return []; // an all-0% invoice has no tax type to get wrong
  const supplierState = inv.supplierGstin.slice(0, 2);
  const split = inv.cgstPaise + inv.sgstPaise;
  const intra = supplierState === inv.placeOfSupply;
  const wrong = intra ? inv.igstPaise > 0 || split === 0 : split > 0;
  if (!wrong) return [];
  return [
    {
      code: 'TAX_TYPE_MISMATCH',
      subject: 'invoice',
      severity: 'block',
      facts: {
        supplierState,
        placeOfSupply: inv.placeOfSupply,
        cgstPaise: inv.cgstPaise,
        sgstPaise: inv.sgstPaise,
        igstPaise: inv.igstPaise,
      },
      amountAtRiskPaise: totalGstPaise(inv),
    },
  ];
}

const RATES_BEFORE_REFORM = [0, 500, 1200, 1800, 2800];
const RATES_FROM_REFORM = [0, 500, 1800, 4000];
/** The GST rationalisation took effect on 22 Sep 2025: 12% and 28% went, 40% arrived. */
export const SLAB_REFORM_DATE = '2025-09-22';

export function validRatesOn(isoDate: string): readonly number[] {
  return isoDate >= SLAB_REFORM_DATE ? RATES_FROM_REFORM : RATES_BEFORE_REFORM;
}

/**
 * `poRatesBp` maps an invoice line number to the rate of the PO line it matched, or is `null`
 * when the invoice has no PO (the slab check still runs; the comparison does not).
 */
export function gstRateInvalid(
  inv: NormInvoice,
  poRatesBp: Readonly<Record<number, number>> | null,
): RuleException[] {
  const valid = validRatesOn(inv.invoiceDate);
  const found: RuleException[] = [];
  for (const line of inv.lines) {
    const poRate = poRatesBp?.[line.lineNo];
    const slabBad = !valid.includes(line.gstRateBp);
    const poBad = poRate !== undefined && poRate !== line.gstRateBp;
    if (!slabBad && !poBad) continue;
    const facts: Record<string, number | string> = {
      rateBp: line.gstRateBp,
      reason: poBad ? 'PO_RATE' : 'SLAB',
      invoiceDate: inv.invoiceDate,
    };
    let amount = line.taxPaise;
    if (poBad) {
      facts.poRateBp = poRate;
      amount = Math.abs(line.taxPaise - mulDivRoundHalfUp(line.taxablePaise, poRate, 10_000));
    }
    found.push({
      code: 'GST_RATE_INVALID',
      subject: `line:${line.lineNo}`,
      severity: 'review',
      facts,
      amountAtRiskPaise: amount,
    });
  }
  return found;
}

/** One exception per invoice; `failedChecks` names every check over the tolerance, the largest gap is at risk. */
export type TotalField = 'taxableTotal' | 'cgstTotal' | 'sgstTotal' | 'igstTotal' | 'grandTotal';

/**
 * `unverified` names header totals that failed grounding (FIELD_UNVERIFIED). A check that reads
 * one of them is skipped, so one root cause gives one exception (PRD suppression rules).
 */
export function taxMathError(
  inv: NormInvoice,
  tolerancePaise: number,
  unverified: ReadonlySet<TotalField> = new Set(),
): RuleException[] {
  const failed: string[] = [];
  let largest = 0;
  const check = (name: string, expected: number, actual: number) => {
    const gap = Math.abs(expected - actual);
    if (gap > tolerancePaise) {
      failed.push(name);
      largest = Math.max(largest, gap);
    }
  };
  for (const l of inv.lines) {
    check(
      `line_taxable:${l.lineNo}`,
      mulDivRoundHalfUp(l.qtyMilli, l.unitPricePaise, 1000),
      l.taxablePaise,
    );
    check(
      `line_tax:${l.lineNo}`,
      mulDivRoundHalfUp(l.taxablePaise, l.gstRateBp, 10_000),
      l.taxPaise,
    );
    if (l.igstPaise === 0) check(`cgst_sgst:${l.lineNo}`, l.cgstPaise, l.sgstPaise);
  }
  const bad = (...names: TotalField[]) => names.some((n) => unverified.has(n));
  if (!bad('taxableTotal')) {
    check(
      'taxable_sum',
      inv.lines.reduce((n, l) => n + l.taxablePaise, 0),
      inv.taxablePaise,
    );
  }
  if (inv.igstPaise === 0 && !bad('cgstTotal', 'sgstTotal', 'igstTotal')) {
    check('cgst_sgst', inv.cgstPaise, inv.sgstPaise);
  }
  if (!bad('taxableTotal', 'cgstTotal', 'sgstTotal', 'igstTotal', 'grandTotal')) {
    check(
      'total',
      inv.taxablePaise + inv.cgstPaise + inv.sgstPaise + inv.igstPaise,
      inv.totalPaise,
    );
  }
  if (failed.length === 0) return [];
  return [
    {
      code: 'TAX_MATH_ERROR',
      subject: 'invoice',
      severity: 'block',
      facts: { failedChecks: failed.join(','), maxGapPaise: largest },
      amountAtRiskPaise: largest,
    },
  ];
}
