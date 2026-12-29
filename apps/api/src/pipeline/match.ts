import {
  amountAtRisk,
  awaitsDocument,
  type EvalInvoice,
  type EvalLine,
  type EvalPolicy,
  type ExceptionView,
  evaluateSequence,
  isCritical,
  mulDivRoundHalfUp,
  type PoInput,
  pacificDate,
  type RuleException,
  releasedStatus,
  route,
  tierFor,
} from '@concord/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { type Db, inChunks } from '../db/client';
import { detId, exceptionId, lineMatchId } from '../db/ids';
import {
  decisions,
  exceptions,
  fieldExtractions,
  grnLines,
  grns,
  invoiceLines,
  invoices,
  lineMatches,
  poLines,
  purchaseOrders,
  vendors,
} from '../db/schema';
import { awaitingDocumentGstins, type FailedDocument } from './awaiting';
import { effectiveFields } from './fields';
import { evalPolicy } from './policy';
import { isSampleBatch, parseKey, sameScope, scopedKey } from './scope';
import type { PipelineDeps } from './types';

/** Statuses an invoice may be re-routed from. Approved, rejected and failed invoices are never touched. */
const ROUTABLE = ['extracted', 'validated', 'matched', 'ready', 'exception', 'on_hold'] as const;
const COUNTED = [...ROUTABLE, 'approved', 'rejected'] as const;

const compact = (s: string | null | undefined): string =>
  (s ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

export interface MatchGroup {
  /** `po:{poId}` or `vendor:{gstin}`: invoices evaluated together, in (date, id) order. */
  key: string;
}

/**
 * `plan-match`: resolves each extracted invoice's vendor (by supplier GSTIN) and PO (by the printed
 * number, ignoring case and punctuation), writes `vendor_id` and `po_id`, and returns the groups.
 * Invoices on one PO are matched together because they share running totals; invoices with no PO
 * group by supplier GSTIN so duplicates are still found.
 */
export async function planMatch(
  deps: Pick<PipelineDeps, 'db'>,
  batchId: string,
): Promise<string[]> {
  const { db } = deps;
  const rows = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.batchId, batchId), inArray(invoices.status, [...ROUTABLE])));
  if (rows.length === 0) return [];
  const sampleBatchId = (await isSampleBatch(db, batchId)) ? batchId : null;
  const pos = await db.select().from(purchaseOrders);
  const byPo = new Map(pos.map((p) => [compact(p.poNumber), p]));
  const vs = await db.select().from(vendors);
  const byGstin = new Map(vs.map((v) => [v.gstin ?? '', v]));
  const poFields = effectiveFields(
    rows,
    await inChunks(
      rows.map((r) => r.id),
      (slice) =>
        db
          .select()
          .from(fieldExtractions)
          .where(
            and(
              inArray(fieldExtractions.invoiceId, slice),
              eq(fieldExtractions.field, 'poNumber'),
              eq(fieldExtractions.lineNo, 0),
            ),
          ),
    ),
  );
  const poText = new Map(poFields.map((f) => [f.invoiceId ?? '', f.valueRaw ?? f.valueNorm]));
  const keys = new Set<string>();
  for (const r of rows) {
    const po = byPo.get(compact(poText.get(r.id)));
    const vendor = byGstin.get(r.supplierGstin ?? '');
    await db
      .update(invoices)
      .set({ vendorId: vendor?.id ?? null, poId: po?.id ?? null })
      .where(eq(invoices.id, r.id));
    keys.add(scopedKey(po ? `po:${po.id}` : `vendor:${r.supplierGstin ?? 'none'}`, sampleBatchId));
  }
  return [...keys].sort();
}

async function loadPo(
  db: Db,
  poId: string,
): Promise<{ po: PoInput; ids: Map<number, string> } | null> {
  const [p] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
  if (!p) return null;
  const [vendor] = p.vendorId
    ? await db.select().from(vendors).where(eq(vendors.id, p.vendorId))
    : [];
  const lines = await db.select().from(poLines).where(eq(poLines.poId, poId));
  const ids = new Map(lines.map((l) => [l.lineNo ?? 0, l.id]));
  const lineById = new Map(lines.map((l) => [l.id, l.lineNo ?? 0]));
  const receipts = await db
    .select({
      line: grnLines.poLineId,
      got: grnLines.qtyReceivedMilli,
      bad: grnLines.qtyRejectedMilli,
    })
    .from(grnLines)
    .innerJoin(grns, eq(grns.id, grnLines.grnId))
    .where(eq(grns.poId, poId));
  const accepted: Record<number, number> = {};
  for (const r of receipts) {
    const n = lineById.get(r.line ?? '');
    if (n !== undefined) accepted[n] = (accepted[n] ?? 0) + (r.got ?? 0) - (r.bad ?? 0);
  }
  return {
    ids,
    po: {
      poNumber: p.poNumber ?? '',
      vendorGstin: vendor?.gstin ?? '',
      acceptedByLine: accepted,
      lines: lines
        .map((l) => ({
          lineNo: l.lineNo ?? 0,
          sku: l.sku,
          hsn: l.hsn,
          description: l.description ?? '',
          uom: l.uom ?? '',
          packSizeMilli: l.packSizeMilli,
          qtyMilli: l.qtyMilli ?? 0,
          unitPricePaise: l.unitPricePaise ?? 0,
          gstRateBp: l.gstRateBp ?? 0,
        }))
        .sort((a, b) => a.lineNo - b.lineNo),
    },
  };
}

type InvRow = typeof invoices.$inferSelect;
type LineRow = typeof invoiceLines.$inferSelect;
type FieldRow = typeof fieldExtractions.$inferSelect;

/** An invoice's stored rows as the evaluator's input. The T-19 normalised-invoice builder. */
export function toEvalInvoice(inv: InvRow, lines: LineRow[], fields: FieldRow[]): EvalInvoice {
  const igst = inv.igstPaise ?? 0;
  const gstField = fields.filter((f) => f.field === 'gstRate' && (f.lineNo ?? 0) > 0);
  // A rate that came from the tax total (decision 0026) has no printed text, so the rate rules use the invoice-level path.
  const ratesPrinted = gstField.some((f) => f.valueRaw !== null);
  const unverified = fields
    .filter(
      (f) =>
        f.grounded === 0 &&
        (f.lineNo ?? 0) > 0 &&
        (f.field === 'quantity' || f.field === 'unitPrice'),
    )
    .map((f) => ({
      lineNo: f.lineNo ?? 0,
      field: f.field === 'quantity' ? ('qty' as const) : ('price' as const),
    }));
  const totalFields = [
    'taxableTotal',
    'cgstTotal',
    'sgstTotal',
    'igstTotal',
    'grandTotal',
  ] as const;
  const unverifiedTotals = totalFields.filter((n) =>
    fields.some((f) => f.field === n && f.lineNo === 0 && f.grounded === 0),
  );
  const evalLines: EvalLine[] = [...lines]
    .sort((a, b) => (a.lineNo ?? 0) - (b.lineNo ?? 0))
    .map((l) => {
      const taxable = l.taxablePaise ?? 0;
      const rate = l.gstRateBp ?? 0;
      // The printed line tax when the row had one figure; else computed, which leaves the line-level check blind.
      const tax = l.taxPaise ?? mulDivRoundHalfUp(taxable, rate, 10_000);
      const half = Math.floor(tax / 2);
      return {
        lineNo: l.lineNo ?? 0,
        qtyMilli: l.qtyMilli ?? 0,
        unitPricePaise: l.unitPricePaise ?? 0,
        taxablePaise: taxable,
        gstRateBp: rate,
        taxPaise: tax,
        cgstPaise: igst > 0 ? 0 : half,
        sgstPaise: igst > 0 ? 0 : tax - half,
        igstPaise: igst > 0 ? tax : 0,
        sku: l.sku,
        hsn: l.hsn,
        description: l.description ?? '',
        uom: l.uom,
      };
    });
  const poText = fields.find((f) => f.field === 'poNumber' && f.lineNo === 0);
  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumberNorm ?? '',
    poNumber: poText?.valueRaw ?? null,
    bankHash: inv.bankAccountHash,
    ratesPrinted,
    rejected: inv.status === 'rejected',
    unverified,
    unverifiedTotals,
    invoice: {
      invoiceDate: inv.invoiceDate ?? '',
      supplierGstin: inv.supplierGstin ?? '',
      buyerGstin: inv.buyerGstin,
      placeOfSupply: inv.placeOfSupply ?? '',
      taxablePaise: inv.taxablePaise ?? 0,
      cgstPaise: inv.cgstPaise ?? 0,
      sgstPaise: inv.sgstPaise ?? 0,
      igstPaise: igst,
      totalPaise: inv.totalPaise ?? 0,
      lines: evalLines,
    },
  };
}

/** FIELD_UNVERIFIED: one per line that has an unverified quantity or price, one per other unverified critical field. */
export function unverifiedExceptions(fields: FieldRow[]): RuleException[] {
  const bad = fields.filter((f) => f.grounded === 0);
  const byLine = new Map<number, string[]>();
  const lineReasons = new Map<number, string[]>();
  const out: RuleException[] = [];
  for (const f of bad) {
    const line = f.lineNo ?? 0;
    const name = f.field ?? '';
    if (name.startsWith('hsn.')) continue;
    if (line === 0) {
      out.push({
        code: 'FIELD_UNVERIFIED',
        subject: `field:${name}`,
        severity: 'review',
        facts: f.failReason ? { field: name, reason: f.failReason } : { field: name },
        amountAtRiskPaise: 0,
      });
    } else if (isCritical('line', name)) {
      byLine.set(line, [...(byLine.get(line) ?? []), name]);
      if (f.failReason) {
        lineReasons.set(line, [...(lineReasons.get(line) ?? []), `${name}:${f.failReason}`]);
      }
    }
  }
  for (const [line, names] of [...byLine].sort((a, b) => a[0] - b[0])) {
    out.push({
      code: 'FIELD_UNVERIFIED',
      subject: `line:${line}`,
      severity: 'review',
      facts: {
        fields: names.sort().join(','),
        ...(lineReasons.has(line)
          ? { reasons: (lineReasons.get(line) ?? []).sort().join(',') }
          : {}),
      },
      amountAtRiskPaise: 0,
    });
  }
  return out;
}

/**
 * `match:{key}`: evaluates every counted invoice of the group, from all batches, in (date, id)
 * order, so the running totals and duplicate checks are the same whichever batch an invoice came
 * from; then writes exceptions, line matches and the routed status for the invoices that may still
 * change. Every write is an upsert on a deterministic id, and a second run changes nothing.
 */
export async function matchGroup(
  deps: Pick<PipelineDeps, 'db' | 'blobs' | 'routePolicy' | 'report' | 'now'>,
  key: string,
  asOf: string,
): Promise<{ invoices: number; exceptions: number; docIds: string[] }> {
  const { db } = deps;
  const { base, sampleBatchId } = parseKey(key);
  const [kind, ...rest] = base.split(':');
  const id = rest.join(':');
  const scope = sameScope(db, sampleBatchId);
  const where =
    kind === 'po'
      ? eq(invoices.poId, id)
      : and(
          isNull(invoices.poId),
          id === 'none' ? isNull(invoices.supplierGstin) : eq(invoices.supplierGstin, id),
        );
  const rows = await db
    .select()
    .from(invoices)
    .where(and(where, scope, inArray(invoices.status, [...COUNTED])));
  if (rows.length === 0) return { invoices: 0, exceptions: 0, docIds: [] };
  const ids = rows.map((r) => r.id);
  const lineRows = await inChunks(ids, (slice) =>
    db.select().from(invoiceLines).where(inArray(invoiceLines.invoiceId, slice)),
  );
  const fieldRows = effectiveFields(
    rows,
    await inChunks(ids, (slice) =>
      db.select().from(fieldExtractions).where(inArray(fieldExtractions.invoiceId, slice)),
    ),
  );
  // An invoice a person put on hold stays on hold until a person acts (decision 0037).
  const lastDecision = new Map<string, string>();
  for (const d of (
    await inChunks(ids, (slice) =>
      db.select().from(decisions).where(inArray(decisions.invoiceId, slice)),
    )
  ).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
    lastDecision.set(d.invoiceId ?? '', d.action ?? '');
  }
  const vs = await db.select().from(vendors);
  const vendorsByGstin = Object.fromEntries(
    vs.map((v) => [v.gstin ?? '', { bankHash: v.bankAccountHash ?? '' }]),
  );
  const loaded = kind === 'po' ? await loadPo(db, id) : null;

  const evalInvoices = rows.map((r) =>
    toEvalInvoice(
      r,
      lineRows.filter((l) => l.invoiceId === r.id),
      fieldRows.filter((f) => f.invoiceId === r.id),
    ),
  );
  const results = evaluateSequence(
    { po: loaded?.po ?? null, vendors: vendorsByGstin, policy: evalPolicy as EvalPolicy },
    evalInvoices,
  );

  // Per batch, read once per group: which vendors have an unresolved failed document.
  const waiting = new Map<string, FailedDocument[]>();
  const waitingGstins = async (batchId: string) => {
    const known = waiting.get(batchId);
    if (known) return known;
    const found = await awaitingDocumentGstins(deps, batchId);
    waiting.set(batchId, found);
    return found;
  };
  let written = 0;
  const docIds: string[] = [];
  for (const r of rows) {
    if (!(ROUTABLE as readonly string[]).includes(r.status)) continue;
    const res = results.get(r.id);
    if (!res) continue;
    const fields = fieldRows.filter((f) => f.invoiceId === r.id);
    const excs: RuleException[] = [...res.exceptions, ...unverifiedExceptions(fields)];
    const existing = await db.select().from(exceptions).where(eq(exceptions.invoiceId, r.id));
    const keep = await Promise.all(excs.map((e) => exceptionId(r.id, e.code, e.subject)));
    const stale = existing
      .filter((e) => (e.status ?? 'open') === 'open' && !keep.includes(e.id))
      .map((e) => e.id);
    const status = new Map(existing.map((e) => [e.id, e.status ?? 'open']));

    const views: ExceptionView[] = excs.map((e, i) => ({
      code: e.code,
      severity: e.severity,
      status: (status.get(keep[i] ?? '') as 'open' | 'resolved' | 'waived' | undefined) ?? 'open',
      amountAtRiskPaise: e.amountAtRiskPaise,
    }));
    const receivedOn = pacificDate(r.createdAt);
    // A failed document of this vendor in the batch holds an invoice that would be ready; a
    // person's release of the invoice is final (decision 0045).
    const awaitingDocument =
      lastDecision.get(r.id) !== 'release' &&
      awaitsDocument(r.supplierGstin ?? null, await waitingGstins(r.batchId ?? ''));
    const routed = route(
      { totalPaise: r.totalPaise ?? 0, failedReason: null, receivedOn, awaitingDocument },
      views,
      deps.routePolicy,
      asOf,
    );
    const risk = amountAtRisk(r.totalPaise ?? 0, views);
    // A released invoice is never touchless and never waits for a receipt again (decision 0042).
    const released = lastDecision.get(r.id) === 'release';
    const place = released
      ? releasedStatus(routed, tierFor(r.totalPaise ?? 0, deps.routePolicy.approvalMatrix.tiers))
      : { status: routed.status, requiredRole: routed.requiredRole };
    const heldByUser =
      r.status === 'on_hold' &&
      ['hold', 'request_credit_note'].includes(lastDecision.get(r.id) ?? '');
    const nextStatus = heldByUser ? 'on_hold' : place.status;
    // A NO_RECEIPT whose receipt hold ran out carries the date, so its template says so.
    const expiredOn =
      routed.status === 'exception' && routed.holdExpired ? routed.holdExpiredOn : undefined;
    const factsOf = (e: RuleException) =>
      JSON.stringify(
        e.code === 'NO_RECEIPT' && expiredOn ? { ...e.facts, holdExpiredOn: expiredOn } : e.facts,
      );
    const lineIdByNo = new Map(
      lineRows.filter((l) => l.invoiceId === r.id).map((l) => [l.lineNo ?? 0, l.id]),
    );
    const matchRows = res.matches.flatMap((m) => {
      const lid = lineIdByNo.get(m.invoiceLineNo);
      if (!lid) return [];
      const variance = res.exceptions.some(
        (e) => e.code === 'PRICE_VARIANCE' && e.subject === `line:${m.invoiceLineNo}`,
      );
      return [
        {
          lid,
          poLineId: m.poLineNo === null ? null : (loaded?.ids.get(m.poLineNo) ?? null),
          score: m.scorePpm / 1_000_000,
          parts: JSON.stringify(m.parts),
          // `received_to_date_milli` holds the accepted quantity (received minus rejected).
          billed: res.toDate[m.invoiceLineNo]?.billedMilli ?? 0,
          accepted: res.toDate[m.invoiceLineNo]?.acceptedMilli ?? 0,
          status: m.status === 'unmatched' ? 'unmatched' : variance ? 'variance' : 'matched',
        },
      ];
    });

    // One event per change, and `updated_at` moves only with one: a re-evaluation that finds
    // nothing new says nothing and leaves the invoice as it was.
    const codesNow = [...new Set(excs.map((e) => e.code))].sort();
    const codesBefore = [
      ...new Set(existing.filter((e) => (e.status ?? 'open') === 'open').map((e) => e.code ?? '')),
    ].sort();
    const changed =
      nextStatus !== r.status ||
      place.requiredRole !== (r.requiredRole ?? null) ||
      risk !== (r.amountAtRiskPaise ?? 0) ||
      codesNow.join() !== codesBefore.join();
    // Ids first: awaiting a drizzle query builder would run it, so builders are built synchronously.
    const matchIds = await Promise.all(matchRows.map((m) => lineMatchId(m.lid)));
    const stmts = [
      ...(stale.length > 0 ? [db.delete(exceptions).where(inArray(exceptions.id, stale))] : []),
      ...excs.map((e, i) =>
        db
          .insert(exceptions)
          .values({
            id: keep[i] as string,
            invoiceId: r.id,
            code: e.code,
            severity: e.severity,
            amountAtRiskPaise: e.amountAtRiskPaise,
            facts: factsOf(e),
            status: 'open',
            subject: e.subject,
            createdAt: deps.now(),
          })
          .onConflictDoUpdate({
            target: exceptions.id,
            set: {
              severity: e.severity,
              amountAtRiskPaise: e.amountAtRiskPaise,
              facts: factsOf(e),
              // New facts make the stored sentence stale: it is dropped and the template reads in its place.
              explanation: sql`CASE WHEN ${exceptions.facts} = ${factsOf(e)} THEN ${exceptions.explanation} ELSE NULL END`,
              suggestedAction: sql`CASE WHEN ${exceptions.facts} = ${factsOf(e)} THEN ${exceptions.suggestedAction} ELSE NULL END`,
              citations: sql`CASE WHEN ${exceptions.facts} = ${factsOf(e)} THEN ${exceptions.citations} ELSE NULL END`,
            },
          }),
      ),
      ...matchRows.map((m, i) =>
        db
          .insert(lineMatches)
          .values({
            id: matchIds[i] as string,
            invoiceLineId: m.lid,
            poLineId: m.poLineId,
            score: m.score,
            scoreParts: m.parts,
            status: m.status,
            billedToDateMilli: m.billed,
            receivedToDateMilli: m.accepted,
          })
          .onConflictDoUpdate({
            target: lineMatches.id,
            set: {
              poLineId: sql`excluded.po_line_id`,
              score: sql`excluded.score`,
              scoreParts: sql`excluded.score_parts`,
              status: sql`excluded.status`,
              billedToDateMilli: sql`excluded.billed_to_date_milli`,
              receivedToDateMilli: sql`excluded.received_to_date_milli`,
            },
          }),
      ),
      db
        .update(invoices)
        .set({
          status: nextStatus,
          requiredRole: place.requiredRole,
          amountAtRiskPaise: risk,
          updatedAt: changed ? deps.now() : r.updatedAt,
        })
        .where(eq(invoices.id, r.id)),
      ...(nextStatus === 'approved' && routed.status === 'approved' && !heldByUser
        ? [
            db
              .insert(decisions)
              .values({
                id: await detId('dec', r.id, 'auto'),
                invoiceId: r.id,
                actorId: 'system:policy',
                action: 'approve',
                reason: 'Auto-approved by policy: clean invoice under the auto-approve limit.',
                reviewMs: 0,
                createdAt: deps.now(),
              })
              .onConflictDoNothing(),
          ]
        : []),
    ];
    await db.batch(stmts as unknown as Parameters<typeof db.batch>[0]);
    written += excs.length;
    if (r.docId) docIds.push(r.docId);
    if (changed) {
      await deps.report({
        v: 1,
        type: 'invoice.status',
        invoiceId: r.id,
        status: nextStatus,
        amountAtRiskPaise: risk,
        exceptionCodes: codesNow,
      });
    }
  }
  return { invoices: rows.length, exceptions: written, docIds };
}
