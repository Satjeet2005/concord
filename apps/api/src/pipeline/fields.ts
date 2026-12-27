import type { fieldExtractions, invoices } from '../db/schema';

type FieldRow = typeof fieldExtractions.$inferSelect;
type InvRow = typeof invoices.$inferSelect;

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
