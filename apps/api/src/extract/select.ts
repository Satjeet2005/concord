/** Which invoices an eval run covers: `--layout` and `--only-failed`, as pure functions. */

export interface Pickable {
  caseId: string;
  layout: string;
  inv: { docFile: string };
}

/** What a previous report holds that a resume needs. */
export interface PreviousReport {
  failures?: Array<{ id: string }>;
}

export class SelectionError extends Error {}

export const invoiceId = (i: Pickable): string => `${i.caseId}/${i.inv.docFile}`;

/** Only invoices of `layout`; an unknown layout is an error that lists the known ones. */
export function filterByLayout<T extends Pickable>(items: T[], layout: string): T[] {
  const out = items.filter((i) => i.layout === layout);
  if (out.length === 0) {
    const known = [...new Set(items.map((i) => i.layout))].sort().join(', ');
    throw new SelectionError(`--layout ${layout}: no such layout. Layouts: ${known}`);
  }
  return out;
}

/** Only the invoices `report` dropped; an id this split (or layout) does not hold is an error. */
export function filterOnlyFailed<T extends Pickable>(items: T[], report: PreviousReport): T[] {
  if (!Array.isArray(report.failures))
    throw new SelectionError(
      '--only-failed: the file has no `failures` list: is it an extract report?',
    );
  const ids = new Set(report.failures.map((f) => f.id));
  const out = items.filter((i) => ids.has(invoiceId(i)));
  const have = new Set(out.map(invoiceId));
  const missing = [...ids].filter((id) => !have.has(id));
  if (missing.length)
    throw new SelectionError(`--only-failed: not in this split/layout: ${missing.join(', ')}`);
  return out;
}
