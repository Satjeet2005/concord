import type { ParsedDocument } from '@concord/core';
import { and, eq } from 'drizzle-orm';
import { invoices, vendors } from '../db/schema';
import { spansKey } from '../parse/parse-document';
import type { PipelineDeps } from './types';

/** A GSTIN as printed: 2 digits, 5 letters, 4 digits, a letter, an entity digit or letter, Z, a check character. */
const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g;

/**
 * The vendors (by GSTIN) that have a document in this batch which failed and is not resolved
 * (decision 0045). A document that failed before extraction has no supplier on its row, so it is
 * attributed by reading its parsed text for a GSTIN that belongs to a vendor in the master (the
 * buyer's GSTIN is not in it). A failed document whose text names no master vendor, or that could
 * not be read at all, is attributed to nobody: it fails visibly on its own, and the vendor's other
 * invoices are not held for something we cannot tie to them.
 */
export async function awaitingDocumentGstins(
  deps: Pick<PipelineDeps, 'db' | 'blobs'>,
  batchId: string,
): Promise<Set<string>> {
  const failed = await deps.db
    .select({ docId: invoices.docId, gstin: invoices.supplierGstin })
    .from(invoices)
    .where(and(eq(invoices.batchId, batchId), eq(invoices.status, 'failed')));
  const out = new Set<string>();
  if (failed.length === 0) return out;
  const master = new Set(
    (await deps.db.select({ gstin: vendors.gstin }).from(vendors)).map((v) => v.gstin ?? ''),
  );
  for (const f of failed) {
    if (f.gstin && master.has(f.gstin)) {
      out.add(f.gstin);
      continue;
    }
    const bytes = f.docId ? await deps.blobs.get(spansKey(f.docId)) : null;
    if (!bytes) continue;
    const doc = JSON.parse(new TextDecoder().decode(bytes)) as ParsedDocument;
    const text = doc.spans
      .map((s) => s.text)
      .join('\n')
      .toUpperCase();
    for (const g of text.match(GSTIN) ?? []) if (master.has(g)) out.add(g);
  }
  return out;
}
