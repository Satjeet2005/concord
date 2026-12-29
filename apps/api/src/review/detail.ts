import {
  HEADER_FIELDS,
  type HoldReason,
  type InvoiceDetail,
  LINE_FIELDS,
  type Role,
} from '@concord/contracts';
import { addDays, explainTemplate, pacificDate, type RoutePolicy } from '@concord/core';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  corrections,
  decisions,
  documents,
  exceptions,
  fieldExtractions,
  invoiceFailures,
  invoiceLines,
  invoices,
  lineMatches,
  poLines,
  purchaseOrders,
  users,
  vendors,
} from '../db/schema';
import { spansKey } from '../parse/parse-document';
import { effectiveFields, MANUAL } from '../pipeline/fields';
import { isNumericField } from '../pipeline/rerun';
import type { BlobStore } from '../storage';

type FieldRow = typeof fieldExtractions.$inferSelect;
type CitedValue = InvoiceDetail['header'][string];

const EMPTY: CitedValue = {
  raw: null,
  norm: null,
  page: null,
  bbox: null,
  confidence: 0,
  grounded: false,
  derived: false,
  correctedBy: null,
};

function cited(f: FieldRow | undefined, correctedBy: Role | null): CitedValue {
  if (!f) return EMPTY;
  const norm = f.valueNorm;
  const n =
    norm !== null && isNumericField(f.field ?? '') && /^-?\d+$/.test(norm) ? Number(norm) : norm;
  const bbox = f.bbox ? (JSON.parse(f.bbox) as [number, number, number, number]) : null;
  return {
    raw: f.valueRaw,
    norm: n,
    page: f.page,
    bbox,
    confidence: f.confidence ?? 0,
    grounded: f.grounded === 1,
    // A tax total summed from HSN rows has a value but no printed text.
    derived: f.promptVersion !== MANUAL && f.grounded === 1 && f.valueRaw === null && norm !== null,
    correctedBy,
  };
}

/**
 * Why an invoice is on hold. A person's decision says so; otherwise routing put it there: while a
 * receipt is awaited it has an open `NO_RECEIPT` exception, and while a document of its vendor in
 * the batch has failed it has no open exception at all (decision 0045).
 */
export function holdReasonOf(
  status: string,
  lastAction: string | undefined,
  openCodes: readonly string[] = ['NO_RECEIPT'],
): HoldReason | null {
  if (status !== 'on_hold') return null;
  if (lastAction === 'request_credit_note') return 'CREDIT_NOTE_REQUESTED';
  if (lastAction === 'hold') return 'MANUAL';
  return openCodes.filter((c) => c !== 'AGENT_UNVERIFIED').length === 0
    ? 'AWAITING_DOCUMENT'
    : 'AWAITING_RECEIPT';
}

/** `GET /v1/invoices/:id`. Reads only: it never calls a model; a missing explanation is the template. */
export async function buildDetail(
  db: Db,
  blobs: BlobStore,
  routePolicy: RoutePolicy,
  invoiceId: string,
): Promise<InvoiceDetail | null> {
  const [inv] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!inv) return null;
  const [doc] = inv.docId
    ? await db.select().from(documents).where(eq(documents.id, inv.docId))
    : [];
  const [failure] = await db
    .select()
    .from(invoiceFailures)
    .where(eq(invoiceFailures.invoiceId, invoiceId));
  const [vendor] = inv.vendorId
    ? await db.select().from(vendors).where(eq(vendors.id, inv.vendorId))
    : [];
  const [po] = inv.poId
    ? await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, inv.poId))
    : [];
  const fields = effectiveFields(
    [inv],
    await db.select().from(fieldExtractions).where(eq(fieldExtractions.invoiceId, invoiceId)),
  );
  const fixes = await db
    .select()
    .from(corrections)
    .where(eq(corrections.invoiceId, invoiceId))
    .orderBy(asc(corrections.createdAt));
  const people = await db.select().from(users);
  const roleOf = new Map(people.map((u) => [u.id, u.role as Role]));
  const nameOf = new Map(people.map((u) => [u.id, u.name ?? u.id]));
  const correctedBy = new Map<string, Role | null>();
  for (const c of fixes) {
    correctedBy.set(`${c.lineNo ?? 0}|${c.field}`, roleOf.get(c.actorId ?? '') ?? null);
  }
  const pick = (lineNo: number, name: string) =>
    cited(
      fields.find((f) => f.lineNo === lineNo && f.field === name),
      correctedBy.get(`${lineNo}|${name}`) ?? null,
    );

  const lineRows = await db
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, invoiceId))
    .orderBy(asc(invoiceLines.lineNo));
  const matchRows = lineRows.length
    ? await db
        .select()
        .from(lineMatches)
        .where(
          inArray(
            lineMatches.invoiceLineId,
            lineRows.map((l) => l.id),
          ),
        )
    : [];
  const poLineRows = inv.poId
    ? await db.select().from(poLines).where(eq(poLines.poId, inv.poId))
    : [];
  const poLineNo = new Map(poLineRows.map((p) => [p.id, p.lineNo ?? 0]));

  const excRows = await db
    .select()
    .from(exceptions)
    .where(eq(exceptions.invoiceId, invoiceId))
    .orderBy(asc(exceptions.code), asc(exceptions.subject));
  const agentFailed = excRows.some((e) => e.code === 'AGENT_UNVERIFIED' && e.status === 'open');
  const decisionRows = await db
    .select()
    .from(decisions)
    .where(eq(decisions.invoiceId, invoiceId))
    .orderBy(asc(decisions.createdAt));

  const spans = await blobs.get(spansKey(inv.docId ?? ''));
  const pages = spans
    ? ((JSON.parse(new TextDecoder().decode(spans)) as { pages?: InvoiceDetail['pages'] }).pages ??
      [])
    : [];

  const asOf = pacificDate(Date.now());
  const openCodes = excRows.filter((e) => (e.status ?? 'open') === 'open').map((e) => e.code ?? '');
  const holdReason = holdReasonOf(inv.status, decisionRows.at(-1)?.action ?? undefined, openCodes);
  // A hold for a failed document has no expiry: it clears when the document is resolved.
  const holdExpiresOn =
    inv.status === 'on_hold' && holdReason !== 'AWAITING_DOCUMENT'
      ? addDays(pacificDate(inv.createdAt), routePolicy.receiptHoldDays.value)
      : null;
  void asOf;

  return {
    id: inv.id,
    batchId: inv.batchId ?? '',
    docId: inv.docId ?? '',
    filename: doc?.filename ?? null,
    status: inv.status as InvoiceDetail['status'],
    requiredRole: (inv.requiredRole as Role | null) ?? null,
    amountAtRiskPaise: inv.amountAtRiskPaise ?? 0,
    totalPaise: inv.totalPaise,
    promptVersion: inv.promptVersion,
    holdReason,
    holdExpiresOn,
    failure: failure ? { reason: failure.reason, detail: failure.detail } : null,
    vendor: vendor ? { id: vendor.id, name: vendor.name ?? '', gstin: vendor.gstin ?? '' } : null,
    po: po ? { id: po.id, poNumber: po.poNumber ?? '' } : null,
    pages,
    header: Object.fromEntries(HEADER_FIELDS.map((n) => [n, pick(0, n)])),
    lines: lineRows.map((l) => {
      const m = matchRows.find((x) => x.invoiceLineId === l.id);
      const parts = m?.scoreParts ? (JSON.parse(m.scoreParts) as Record<string, number>) : null;
      return {
        lineNo: l.lineNo ?? 0,
        fields: Object.fromEntries(LINE_FIELDS.map((n) => [n, pick(l.lineNo ?? 0, n)])),
        match:
          m && m.poLineId
            ? {
                poLineNo: poLineNo.get(m.poLineId) ?? 0,
                score: m.score ?? 0,
                scoreParts: {
                  code: parts?.code ?? 0,
                  desc: parts?.desc ?? 0,
                  price: parts?.price ?? 0,
                  qty: parts?.qty ?? 0,
                },
                status: (m.status ?? 'matched') as 'matched' | 'variance' | 'unmatched',
                billedToDateMilli: m.billedToDateMilli ?? 0,
                acceptedToDateMilli: m.receivedToDateMilli ?? 0,
              }
            : null,
      };
    }),
    exceptions: excRows.map((e) => {
      const facts = Object.fromEntries(
        Object.entries(JSON.parse(e.facts ?? '{}') as Record<string, unknown>).filter(
          (kv): kv is [string, string | number] =>
            typeof kv[1] === 'string' || typeof kv[1] === 'number',
        ),
      );
      const code = (e.code ?? '') as InvoiceDetail['exceptions'][number]['code'];
      const severity = e.severity === 'block' ? 'block' : 'review';
      const t = explainTemplate({ id: e.id, code, severity, subject: e.subject, facts });
      const stored = e.explanation !== null && e.suggestedAction !== null;
      return {
        id: e.id,
        code,
        severity,
        subject: e.subject,
        amountAtRiskPaise: e.amountAtRiskPaise ?? 0,
        facts,
        explanation: stored ? (e.explanation as string) : t.summary,
        suggestedAction: (stored
          ? e.suggestedAction
          : t.suggestedAction) as InvoiceDetail['exceptions'][number]['suggestedAction'],
        citations: stored && e.citations ? JSON.parse(e.citations) : t.citations,
        status: (e.status ?? 'open') as 'open' | 'resolved' | 'waived',
        verified: !agentFailed,
      };
    }),
    decisions: decisionRows.map((d) => ({
      actorName: nameOf.get(d.actorId ?? '') ?? d.actorId ?? '',
      action: d.action as InvoiceDetail['decisions'][number]['action'],
      reason: d.reason,
      createdAt: d.createdAt ?? 0,
    })),
  };
}
