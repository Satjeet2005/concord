import type { GroundedField } from '@concord/core';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { fieldExtractionId, invoiceId, invoiceLineId } from '../db/ids';
import {
  batches,
  documents,
  fieldExtractions,
  invoiceFailures,
  invoiceLines,
  invoices,
} from '../db/schema';
import { hashBankAccount, last4 } from '../security';
import { SHARED_SOURCES, sharedOwner } from './fields';

/** Rows per multi-row INSERT: D1 allows 100 bound parameters per statement. */
const ROWS = 7;
const chunk = <T>(xs: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

/** The invoice row for a document: created `received`, never reset by a retry. Returns its id. */
export async function ensureInvoice(
  db: Db,
  o: { batchId: string; docId: string; now: number },
): Promise<string> {
  const id = await invoiceId(o.docId);
  await db
    .insert(invoices)
    .values({
      id,
      batchId: o.batchId,
      docId: o.docId,
      status: 'received',
      createdAt: o.now,
      updatedAt: o.now,
    })
    .onConflictDoNothing();
  return id;
}

/** An expected failure: the invoice is `failed` with a reason. An upsert, so a retry changes nothing. */
export async function failInvoice(
  db: Db,
  o: {
    batchId: string;
    docId: string;
    reason: string;
    detail?: string;
    step: string;
    now: number;
  },
): Promise<string> {
  const id = await ensureInvoice(db, o);
  const row = {
    invoiceId: id,
    reason: o.reason,
    detail: o.detail ?? null,
    step: o.step,
    createdAt: o.now,
  };
  await db.batch([
    db.update(invoices).set({ status: 'failed', updatedAt: o.now }).where(eq(invoices.id, id)),
    db
      .insert(invoiceFailures)
      .values(row)
      .onConflictDoUpdate({ target: invoiceFailures.invoiceId, set: row }),
  ]);
  return id;
}

const text = (v: string | number | null | undefined): string | null =>
  v === null || v === undefined ? null : String(v);
const int = (v: string | number | null | undefined): number | null =>
  typeof v === 'number' && Number.isInteger(v) ? v : null;

/** The key rows of a document's shared extraction are stored under, or null for a real upload. */
async function sharedOwnerOf(db: Db, docId: string): Promise<string | null> {
  const [d] = await db
    .select({ sha256: documents.sha256, source: batches.source })
    .from(documents)
    .innerJoin(batches, eq(batches.id, documents.batchId))
    .where(eq(documents.id, docId));
  const shared = (SHARED_SOURCES as readonly (string | null)[]).includes(d?.source ?? null);
  return d?.sha256 && shared ? sharedOwner(d.sha256) : null;
}

type NewFieldRow = typeof fieldExtractions.$inferInsert;
const COMPARED = [
  'valueRaw',
  'valueNorm',
  'spanIds',
  'page',
  'bbox',
  'confidence',
  'grounded',
  'failReason',
] as const;

/**
 * The rows that are not already stored, or that differ from what is (a new model or code for the same
 * prompt version): a batch that finds the document's rows unchanged writes none of them.
 */
async function changedRows<T extends NewFieldRow>(
  db: Db,
  owner: string,
  promptVersion: string,
  rows: T[],
): Promise<T[]> {
  const stored = await db
    .select()
    .from(fieldExtractions)
    .where(
      and(eq(fieldExtractions.invoiceId, owner), eq(fieldExtractions.promptVersion, promptVersion)),
    );
  const byKey = new Map(stored.map((r) => [`${r.lineNo}|${r.field}`, r]));
  return rows.filter((r) => {
    const old = byKey.get(`${r.lineNo}|${r.field}`);
    return !old || COMPARED.some((k) => (old[k] ?? null) !== (r[k] ?? null));
  });
}

/**
 * Writes one extraction: the header onto `invoices`, each line onto `invoice_lines`, and every
 * field (value, citation, grounding) onto `field_extractions`. Every row is an upsert on a
 * deterministic id or unique key, so a retried step rewrites the same rows (PRD "Idempotency").
 * The invoice moves to `extracted` only from `received` or `extracted`: a re-run never drags an
 * invoice that has already been routed back.
 */
export async function saveExtraction(
  db: Db,
  o: {
    batchId: string;
    docId: string;
    fields: GroundedField[];
    promptVersion: string;
    pepper: string;
    now: number;
  },
): Promise<{ invoiceId: string; lines: number; fields: number }> {
  const id = await ensureInvoice(db, o);
  const byKey = new Map(o.fields.map((f) => [f.key, f]));
  const h = (name: string) => byKey.get(`header.${name}`);
  const account = h('bankAccount')?.norm;
  const lineNos = [...new Set(o.fields.filter((f) => f.scope === 'line').map((f) => f.index))].sort(
    (a, b) => a - b,
  );

  const header = {
    invoiceNumber: text(h('invoiceNumber')?.raw),
    invoiceNumberNorm: text(h('invoiceNumber')?.norm),
    invoiceDate: text(h('invoiceDate')?.norm),
    supplierGstin: text(h('supplierGstin')?.norm),
    buyerGstin: text(h('buyerGstin')?.norm),
    placeOfSupply: text(h('placeOfSupply')?.norm),
    taxablePaise: int(h('taxableTotal')?.norm),
    cgstPaise: int(h('cgstTotal')?.norm),
    sgstPaise: int(h('sgstTotal')?.norm),
    igstPaise: int(h('igstTotal')?.norm),
    totalPaise: int(h('grandTotal')?.norm),
    bankAccountHash: typeof account === 'string' ? await hashBankAccount(o.pepper, account) : null,
    bankAccountLast4: typeof account === 'string' ? last4(account) : null,
    promptVersion: o.promptVersion,
    updatedAt: o.now,
  };

  const lineRows = await Promise.all(
    lineNos.map(async (n) => {
      const f = (name: string) => byKey.get(`line.${n}.${name}`);
      return {
        id: await invoiceLineId(id, n),
        invoiceId: id,
        lineNo: n,
        sku: text(f('sku')?.raw),
        hsn: text(f('hsn')?.norm),
        description: text(f('description')?.raw),
        uom: text(f('uom')?.norm),
        qtyMilli: int(f('quantity')?.norm),
        unitPricePaise: int(f('unitPrice')?.norm),
        taxablePaise: int(f('lineTaxable')?.norm),
        gstRateBp: int(f('gstRate')?.norm),
        taxPaise: int(f('taxAmount')?.norm),
      };
    }),
  );

  // A sample or showcase document's field rows are shared by every batch that has it (decision 0053):
  // written once under the document's hash, and only the rows that differ from what is stored.
  const owner = await sharedOwnerOf(db, o.docId);
  const fieldRows = await Promise.all(
    o.fields.map(async (f) => {
      const c = f.citation[0];
      const name = f.scope === 'hsn' ? `hsn.${f.field}` : f.field;
      const rowOwner = owner ?? id;
      return {
        id: await fieldExtractionId(
          rowOwner,
          f.scope === 'header' ? 0 : f.index,
          name,
          o.promptVersion,
        ),
        invoiceId: rowOwner,
        lineNo: f.scope === 'header' ? 0 : f.index,
        field: name,
        valueRaw: f.raw,
        valueNorm: text(f.norm),
        spanIds: JSON.stringify(f.spanIds),
        page: c?.page ?? null,
        bbox: c ? JSON.stringify([c.x, c.y, c.w, c.h]) : null,
        confidence: f.confidence,
        grounded: f.grounded ? 1 : 0,
        failReason: f.grounded ? null : (f.reason ?? null),
        attempt: 1,
        promptVersion: o.promptVersion,
      };
    }),
  );

  const toWrite = owner ? await changedRows(db, owner, o.promptVersion, fieldRows) : fieldRows;

  const stmts = [
    db
      .update(invoices)
      .set({
        ...header,
        status: sql`CASE WHEN ${invoices.status} IN ('received','extracted') THEN 'extracted' ELSE ${invoices.status} END`,
      })
      .where(eq(invoices.id, id)),
    ...chunk(lineRows, 6).map((rows) =>
      db
        .insert(invoiceLines)
        .values(rows)
        .onConflictDoUpdate({
          target: invoiceLines.id,
          set: {
            sku: sql`excluded.sku`,
            hsn: sql`excluded.hsn`,
            description: sql`excluded.description`,
            uom: sql`excluded.uom`,
            qtyMilli: sql`excluded.qty_milli`,
            unitPricePaise: sql`excluded.unit_price_paise`,
            taxablePaise: sql`excluded.taxable_paise`,
            gstRateBp: sql`excluded.gst_rate_bp`,
            taxPaise: sql`excluded.tax_paise`,
          },
        }),
    ),
    ...chunk(toWrite, ROWS).map((rows) =>
      db
        .insert(fieldExtractions)
        .values(rows)
        .onConflictDoUpdate({
          target: [
            fieldExtractions.invoiceId,
            fieldExtractions.lineNo,
            fieldExtractions.field,
            fieldExtractions.promptVersion,
          ],
          set: {
            valueRaw: sql`excluded.value_raw`,
            valueNorm: sql`excluded.value_norm`,
            spanIds: sql`excluded.span_ids`,
            page: sql`excluded.page`,
            bbox: sql`excluded.bbox`,
            confidence: sql`excluded.confidence`,
            grounded: sql`excluded.grounded`,
            failReason: sql`excluded.fail_reason`,
          },
        }),
    ),
  ];
  // One D1 batch: one round trip, all or nothing.
  await db.batch(stmts as [(typeof stmts)[number], ...(typeof stmts)[number][]]);
  return { invoiceId: id, lines: lineRows.length, fields: fieldRows.length };
}
