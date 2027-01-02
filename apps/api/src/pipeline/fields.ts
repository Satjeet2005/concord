import { and, eq, inArray, isNotNull, type SQL } from 'drizzle-orm';
import { type Db, inChunks } from '../db/client';
import { batches, documents, fieldExtractions, invoices } from '../db/schema';

type FieldRow = typeof fieldExtractions.$inferSelect;
type InvRow = typeof invoices.$inferSelect;

/**
 * Batches whose documents share their extraction rows (decision 0053): the sample batches and the
 * showcase. A document's `field_extractions` are written once, under `@doc:{sha256}`, and every such
 * batch reads them from there; invoice-level state (status, lines, exceptions, decisions) stays per
 * batch. Real uploads never share.
 */
export const SHARED_SOURCES = ['sample', 'showcase'] as const;
export const SHARED_PREFIX = '@doc:';
/** The `invoice_id` the shared rows of a document are stored under. */
export const sharedOwner = (sha256: string): string => `${SHARED_PREFIX}${sha256}`;

/**
 * The field rows of these invoices, as if each invoice owned them: its own rows (a person's
 * corrections, and rows written before sharing) plus, for an invoice of a sample or showcase batch,
 * the shared rows of its document stamped with the invoice's id. An own row wins over a shared row with
 * the same line, field and version. `only` narrows by field and line, as the callers' queries did.
 */
export async function loadFieldRows(
  db: Db,
  invoiceIds: readonly string[],
  only: { field?: string; lineNo?: number } = {},
): Promise<FieldRow[]> {
  if (invoiceIds.length === 0) return [];
  const narrow = (): SQL[] => [
    ...(only.field !== undefined ? [eq(fieldExtractions.field, only.field)] : []),
    ...(only.lineNo !== undefined ? [eq(fieldExtractions.lineNo, only.lineNo)] : []),
  ];
  const own = await inChunks(invoiceIds, (slice) =>
    db
      .select()
      .from(fieldExtractions)
      .where(and(inArray(fieldExtractions.invoiceId, slice), ...narrow())),
  );
  const links = await inChunks(invoiceIds, (slice) =>
    db
      .select({ invoiceId: invoices.id, sha256: documents.sha256 })
      .from(invoices)
      .innerJoin(documents, eq(documents.id, invoices.docId))
      .innerJoin(batches, eq(batches.id, invoices.batchId))
      .where(
        and(
          inArray(invoices.id, slice),
          inArray(batches.source, [...SHARED_SOURCES]),
          isNotNull(documents.sha256),
        ),
      ),
  );
  if (links.length === 0) return own;
  const owners = [...new Set(links.map((l) => sharedOwner(l.sha256 ?? '')))];
  const shared = await inChunks(owners, (slice) =>
    db
      .select()
      .from(fieldExtractions)
      .where(and(inArray(fieldExtractions.invoiceId, slice), ...narrow())),
  );
  const key = (r: FieldRow, invoiceId: string | null) =>
    `${invoiceId}|${r.lineNo}|${r.field}|${r.promptVersion}`;
  const owned = new Set(own.map((r) => key(r, r.invoiceId)));
  const out = [...own];
  for (const l of links) {
    const owner = sharedOwner(l.sha256 ?? '');
    for (const r of shared) {
      if (r.invoiceId !== owner || owned.has(key(r, l.invoiceId))) continue;
      out.push({ ...r, invoiceId: l.invoiceId });
    }
  }
  return out;
}

/** The `prompt_version` of a row a person wrote through `PATCH /v1/invoices/:id/fields/:name`. */
export const MANUAL = 'manual';

/**
 * The extraction an invoice currently stands on: the rows of its current prompt version, with a
 * person's correction replacing the extracted value for the same field and line. Older versions
 * stay in the table (a reprocess never touches them) but are not read.
 */
export function effectiveFields(invs: readonly InvRow[], rows: readonly FieldRow[]): FieldRow[] {
  const version = new Map(invs.map((i) => [i.id, i.promptVersion]));
  const key = (f: FieldRow) => `${f.invoiceId}|${f.lineNo}|${f.field}`;
  const manual = new Set(rows.filter((f) => f.promptVersion === MANUAL).map(key));
  return rows.filter((f) => {
    if (f.promptVersion === MANUAL) return true;
    const v = version.get(f.invoiceId ?? '');
    if (v && f.promptVersion !== v) return false;
    return !manual.has(key(f));
  });
}
