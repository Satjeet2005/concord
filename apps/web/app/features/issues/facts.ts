import { formatDate, formatInr, formatQty, formatRateBp } from '../../lib/money';
import type { Citation, DecisionAction, SuggestedAction } from '../../lib/types';

const FACT_LABEL: Record<string, string> = {
  invoicePricePaise: 'Invoice price',
  poPricePaise: 'PO price',
  qtyMilli: 'Quantity billed',
  tolerancePct: 'Tolerance',
  poLineNo: 'PO line',
  billedToDateMilli: 'Already billed',
  acceptedMilli: 'Accepted at receipt',
  orderedMilli: 'Ordered',
  poNumber: 'PO number',
  duplicateOf: 'Duplicate of',
  rule: 'Matched by',
  gstin: 'GSTIN',
  supplierGstin: 'Supplier GSTIN',
  reason: 'Reason',
  supplierState: 'Supplier state code',
  placeOfSupply: 'Place of supply code',
  cgstPaise: 'CGST charged',
  sgstPaise: 'SGST charged',
  igstPaise: 'IGST charged',
  rateBp: 'Rate on invoice',
  poRateBp: 'Rate on PO',
  invoiceDate: 'Invoice date',
  expectedTaxPaise: 'Tax expected',
  printedTaxPaise: 'Tax printed',
  differencePaise: 'Difference',
  closestTaxPaise: 'Closest tax',
  linesChecked: 'Lines checked',
  validRatesBp: 'Valid rates',
  failedChecks: 'Checks that failed',
  maxGapPaise: 'Largest gap',
  bestScorePpm: 'Best match score',
};

const humanise = (k: string) =>
  k
    .replace(/(Paise|Milli|Bp|Pct|Ppm)$/, '')
    .replace(/([A-Z])/g, ' $1')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

export const factLabel = (k: string) => FACT_LABEL[k] ?? humanise(k);

/** Units come from the key suffix the core rules use: Paise, Milli, Bp. Nothing is computed here. */
export function factValue(k: string, v: unknown): string {
  if (typeof v === 'number') {
    if (k.endsWith('Paise')) return formatInr(v);
    if (k.endsWith('Milli')) return formatQty(v);
    if (k.endsWith('Bp')) return formatRateBp(v);
    if (k.endsWith('Pct')) return `${v}%`;
    if (k.endsWith('Ppm')) return `${(v / 10_000).toFixed(1)}%`;
    return String(v);
  }
  if (typeof v === 'string') {
    if (k === 'invoiceDate' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDate(v);
    if (/^[A-Z_]+$/.test(v)) return v.toLowerCase().replace(/_/g, ' ');
    return v;
  }
  // Facts come from rules that evolve (lists of rates, flags, nested detail): never hand React an object.
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map((x) => factValue(k, x)).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function citationLabel(c: Citation): string {
  switch (c.kind) {
    case 'field':
      return c.lineNo ? `${c.field ?? 'field'} · line ${c.lineNo}` : (c.field ?? 'field');
    case 'clause':
      return c.clauseId ?? 'policy clause';
    case 'po_line':
      return `${c.poNumber ?? 'PO'} · line ${c.lineNo ?? '?'}`;
    case 'grn':
      return c.grnNumber ?? 'receipt';
    case 'invoice':
      return c.invoiceId ?? 'invoice';
  }
}

export const ACTION_LABEL: Record<SuggestedAction, string> = {
  approve: 'Approve',
  hold: 'Hold',
  reject: 'Reject',
  request_credit_note: 'Ask for a credit note',
  fix_field: 'Fix the field',
};

/** The past tense of a recorded decision, for the decisions list (a release is a decision too). */
export const DECISION_LABEL: Record<DecisionAction, string> = {
  approve: 'approved',
  hold: 'put on hold',
  reject: 'rejected',
  request_credit_note: 'asked for a credit note',
  release: 'released the hold',
};

/**
 * Open exceptions first, blocking before review within each group; the API's order breaks ties. Every
 * exception is shown: a person decides on the whole invoice, so none may hide behind another.
 */
export function sortExceptions<T extends { status: string; severity: string }>(
  xs: readonly T[],
): T[] {
  const rank = (e: T) => (e.status === 'open' ? 0 : 2) + (e.severity === 'block' ? 0 : 1);
  return xs
    .map((e, i) => ({ e, i }))
    .sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i)
    .map((x) => x.e);
}
