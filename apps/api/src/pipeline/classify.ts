import type { DocKind } from '@concord/contracts';

/**
 * A heuristic on page-1 text (PRD "Classify"): a single clear hit decides. A text that matches
 * more than one kind, or none, is left to the model.
 */
export function classifyHeuristic(page1: string): DocKind | null {
  const t = page1.toUpperCase();
  // TAX INVOICE is decisive even when the text also mentions a purchase order or a GRN (a PO or GRN is never titled so).
  if (/\bTAX INVOICE\b/.test(t)) return 'invoice';
  const hits = new Set<DocKind>();
  if (/\bTAX INVOICE\b|\bINVOICE\b/.test(t)) hits.add('invoice');
  if (/\bPURCHASE ORDER\b/.test(t)) hits.add('po');
  if (/\bGOODS RECEIPT\b|\bGRN\b/.test(t)) hits.add('grn');
  if (hits.size !== 1) return null;
  return [...hits][0] ?? null;
}

/** A PO number as the masters print it, for example `PO/26-27/0042`. */
export const PO_NUMBER = /\bPO\/\d{2}-\d{2}\/\d{3,6}\b/i;
/** A GRN number, for example `GRN/26-27/0042`. */
export const GRN_NUMBER = /\bGRN\/\d{2}-\d{2}\/\d{3,6}\b/i;
