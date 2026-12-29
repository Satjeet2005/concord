import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { fieldExtractionId } from '../db/ids';
import { fieldExtractions, invoiceLines, invoices } from '../db/schema';
import { hashBankAccount, last4 } from '../security';
import { MANUAL } from './fields';
import { matchGroup, planMatch } from './match';
import { isSampleBatch, scopedKey } from './scope';
import type { PipelineDeps } from './types';

type RerunDeps = Pick<PipelineDeps, 'db' | 'blobs' | 'routePolicy' | 'report' | 'now'>;
type InvRow = typeof invoices.$inferSelect;

/** The match group an invoice belongs to (same keys `planMatch` produces). */
export const groupKey = (
  inv: Pick<InvRow, 'poId' | 'supplierGstin'>,
  sampleBatchId: string | null = null,
): string =>
  scopedKey(inv.poId ? `po:${inv.poId}` : `vendor:${inv.supplierGstin ?? 'none'}`, sampleBatchId);

const num = (v: string | number | null): number | null =>
  typeof v === 'number' && Number.isInteger(v) ? v : null;
const str = (v: string | number | null): string | null => (v === null ? null : String(v));

/**
 * Writes a typed field value onto the normalised row it came from: `invoices` for a header field,
 * `invoice_lines` for a line field. Fields with no column of their own (PO number, supplier name,
 * IFSC) are read from `field_extractions` instead.
 */
export async function applyFieldToRow(
  db: Db,
  o: {
    invoiceId: string;
    lineNo: number;
    field: string;
    raw: string | null;
    norm: string | number | null;
    pepper: string;
    now: number;
  },
): Promise<void> {
  const { raw, norm } = o;
  if (o.lineNo === 0) {
    const set = await headerColumns(o.field, raw, norm, o.pepper);
    if (set) {
      await db
        .update(invoices)
        .set({ ...set, updatedAt: o.now })
        .where(eq(invoices.id, o.invoiceId));
    }
    return;
  }
  const lineSet: Record<string, Partial<typeof invoiceLines.$inferInsert>> = {
    sku: { sku: raw },
    hsn: { hsn: str(norm) },
    description: { description: raw },
    uom: { uom: str(norm) },
    quantity: { qtyMilli: num(norm) },
    unitPrice: { unitPricePaise: num(norm) },
    lineTaxable: { taxablePaise: num(norm) },
    gstRate: { gstRateBp: num(norm) },
    taxAmount: { taxPaise: num(norm) },
  };
  const set = lineSet[o.field];
  if (!set) return;
  const rows = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, o.invoiceId));
  const target = rows.find((l) => l.lineNo === o.lineNo);
  if (target) await db.update(invoiceLines).set(set).where(eq(invoiceLines.id, target.id));
}

async function headerColumns(
  field: string,
  raw: string | null,
  norm: string | number | null,
  pepper: string,
): Promise<Partial<typeof invoices.$inferInsert> | null> {
  switch (field) {
    case 'invoiceNumber':
      return { invoiceNumber: raw, invoiceNumberNorm: str(norm) };
    case 'invoiceDate':
      return { invoiceDate: str(norm) };
    case 'supplierGstin':
      return { supplierGstin: str(norm) };
    case 'buyerGstin':
      return { buyerGstin: str(norm) };
    case 'placeOfSupply':
      return { placeOfSupply: str(norm) };
    case 'taxableTotal':
      return { taxablePaise: num(norm) };
    case 'cgstTotal':
      return { cgstPaise: num(norm) };
    case 'sgstTotal':
      return { sgstPaise: num(norm) };
    case 'igstTotal':
      return { igstPaise: num(norm) };
    case 'grandTotal':
      return { totalPaise: num(norm) };
    case 'bankAccount': {
      const account = typeof norm === 'string' ? norm : null;
      return {
        bankAccountHash: account ? await hashBankAccount(pepper, account) : null,
        bankAccountLast4: account ? last4(account) : null,
      };
    }
    default:
      return null;
  }
}

/** After a reprocess has rewritten the columns, a person's corrections are applied again on top. */
export async function reapplyManual(
  db: Db,
  invoiceId: string,
  pepper: string,
  now: number,
): Promise<number> {
  const rows = await db
    .select()
    .from(fieldExtractions)
    .where(eq(fieldExtractions.invoiceId, invoiceId));
  const manual = rows.filter((r) => r.promptVersion === MANUAL);
  for (const m of manual) {
    await applyFieldToRow(db, {
      invoiceId,
      lineNo: m.lineNo,
      field: m.field ?? '',
      raw: m.valueRaw,
      norm:
        /^-?\d+$/.test(m.valueNorm ?? '') && isNumericField(m.field ?? '')
          ? Number(m.valueNorm)
          : m.valueNorm,
      pepper,
      now,
    });
  }
  return manual.length;
}

const NUMERIC = new Set([
  'taxableTotal',
  'cgstTotal',
  'sgstTotal',
  'igstTotal',
  'grandTotal',
  'quantity',
  'unitPrice',
  'lineTaxable',
  'gstRate',
  'taxAmount',
]);
export const isNumericField = (f: string): boolean => NUMERIC.has(f);

/** The manual `field_extractions` row id for a field (one per field, so a second fix replaces the first). */
export const manualRowId = (invoiceId: string, lineNo: number, field: string) =>
  fieldExtractionId(invoiceId, lineNo, field, MANUAL);

/**
 * Validate, match and route again for one invoice (US-06): resolve its vendor and PO from the
 * current values, then evaluate the whole group it now belongs to, and the one it left if it moved.
 * Every other invoice in a group is re-evaluated too, because they share running totals, but only
 * invoices that may still change are rewritten. Idempotent.
 */
export async function rerunInvoice(
  deps: RerunDeps,
  invoiceId: string,
  asOf: string,
): Promise<{ keys: string[] }> {
  const { db } = deps;
  const [before] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!before?.batchId) return { keys: [] };
  const sample = (await isSampleBatch(db, before.batchId)) ? before.batchId : null;
  const keys = new Set<string>([groupKey(before, sample)]);
  await planMatch(deps, before.batchId);
  const [after] = await db
    .select()
    .from(invoices)
    .where(inArray(invoices.id, [invoiceId]));
  if (after) keys.add(groupKey(after, sample));
  // Invoices of this batch held for a failed document may be free now (or newly held): evaluate their
  // groups again too (decision 0045).
  const held = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.batchId, before.batchId), eq(invoices.status, 'on_hold')));
  for (const h of held) keys.add(groupKey(h, sample));
  for (const key of [...keys].sort()) await matchGroup(deps, key, asOf);
  return { keys: [...keys].sort() };
}
