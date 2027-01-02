import {
  type ConcordEvent,
  DecisionBody,
  FieldFixBody,
  HEADER_FIELDS,
  type InvoiceStatus,
  LINE_FIELDS,
  ReprocessBody,
  type Role,
} from '@concord/contracts';
import { decide, normaliseField, pacificDate } from '@concord/core';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { inScope, requireUser, requireUserOrVisitor, type UserVars } from '../auth';
import { type Db, makeDb } from '../db/client';
import { detId } from '../db/ids';
import {
  batches,
  corrections,
  decisions,
  exceptions,
  fieldExtractions,
  invoiceLines,
  invoices,
  users,
} from '../db/schema';
import type { Env } from '../env';
import {
  type ExtractPrompt,
  PROMPT_EXTRACT,
  REPLAYABLE_EXTRACT_PROMPTS,
} from '../extract/extract-invoice';
import { effectiveFields, loadFieldRows, MANUAL, SHARED_SOURCES } from '../pipeline/fields';
import { routePolicy } from '../pipeline/policy';
import { applyFieldToRow, manualRowId, rerunInvoice } from '../pipeline/rerun';
import { instanceId, type StageParams } from '../pipeline/stages';
import { sweepHolds } from '../pipeline/steps';
import { problem } from '../problem';
import { buildDetail, holdReasonOf } from '../review/detail';
import { isShowcaseBatch, SHOWCASE_READ_ONLY } from '../showcase';
import { D1BlobStore } from '../storage';

/** How an event reaches the batch's open screens. Tests record it; the Worker entry swaps in the BatchAgent. */
export type EventPublisher = (env: Env, batchId: string, e: ConcordEvent) => Promise<void>;
let publisher: EventPublisher = async () => {};
export const setEventPublisher = (fn: EventPublisher): void => {
  publisher = fn;
};

/**
 * What the review routes need: no model, no Workflow. `report` sends invoice events to the batch's
 * BatchAgent so other open screens update. A failed publish never fails the request: the screens
 * catch up on their next read, and D1 is the truth.
 */
export const reviewDeps = (env: Env) => {
  const db = makeDb(env.DB);
  return {
    db,
    // Matching reads the text of a failed document to tell which vendor it belongs to (decision 0045).
    blobs: new D1BlobStore(env.DB),
    routePolicy,
    report: async (e: ConcordEvent) => {
      const invoiceId = 'invoiceId' in e ? e.invoiceId : undefined;
      if (!invoiceId) return;
      try {
        const [row] = await db
          .select({ batchId: invoices.batchId })
          .from(invoices)
          .where(eq(invoices.id, invoiceId));
        if (row?.batchId) await publisher(env, row.batchId, e);
      } catch (err) {
        console.log(`event publish failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    now: Date.now,
  };
};

type ReprocessParams = Extract<StageParams, { stage: 'reprocess' }>;
/** How a reprocess instance is started. Tests use this default; the Worker entry swaps in the BatchAgent. */
export type ReprocessStarter = (
  env: Env,
  params: ReprocessParams,
) => Promise<{ workflowId: string }>;
let reprocessStarter: ReprocessStarter = async (env, params) => {
  const id = instanceId(params);
  try {
    await env.RECONCILE.create({ id, params });
  } catch (e) {
    if (!/already.*exist|exist.*already|duplicate/i.test(e instanceof Error ? e.message : ''))
      throw e;
  }
  return { workflowId: id };
};
export const setReprocessStarter = (fn: ReprocessStarter): void => {
  reprocessStarter = fn;
};

/** The statuses a person may still change an invoice from. */
const OPEN_STATUSES = ['ready', 'exception', 'on_hold'];

async function actor(db: Db, userId: string, role: Role) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  // The seeded user row carries the limit; without one, the policy's tier for the role applies.
  const tier = routePolicy.approvalMatrix.tiers.find((t) => t.role === role);
  return { role, approvalLimitPaise: u ? u.approvalLimitPaise : (tier?.maxPaise ?? null) };
}

export const invoiceRoutes = new Hono<UserVars>()
  .get('/:id', requireUserOrVisitor, async (c) => {
    const deps = reviewDeps(c.env);
    if (c.get('user').batchId) {
      const [own] = await deps.db
        .select({ batchId: invoices.batchId })
        .from(invoices)
        .where(eq(invoices.id, c.req.param('id')));
      if (!inScope(c.get('user'), own?.batchId)) {
        return problem(c, 404, 'NOT_FOUND', 'No such invoice.');
      }
    }
    // An invoice whose receipt hold has run out is routed again on read (decision 0021). No model call.
    // The showcase is never written, not even by a read: it shows the state it was finished in.
    if (!c.get('user').showcase) {
      await sweepHolds(deps, pacificDate(deps.now()), { invoiceId: c.req.param('id') });
    }
    const detail = await buildDetail(
      deps.db,
      new D1BlobStore(c.env.DB),
      routePolicy,
      c.req.param('id'),
    );
    return detail ? c.json(detail) : problem(c, 404, 'NOT_FOUND', 'No such invoice.');
  })

  .post('/:id/decision', requireUserOrVisitor, async (c) => {
    const parsed = DecisionBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return problem(c, 400, 'VALIDATION_FAILED', 'Send { action, reviewMs, expectedStatus }.');
    }
    const body = parsed.data;
    const deps = reviewDeps(c.env);
    const { db } = deps;
    const id = c.req.param('id');
    const [target] = await db
      .select({ batchId: invoices.batchId })
      .from(invoices)
      .where(eq(invoices.id, id));
    // Whoever asks, a decision on the showcase is refused before anything else is looked at.
    if (await isShowcaseBatch(c.env, target?.batchId)) {
      return problem(c, 403, 'FORBIDDEN_ROLE', SHOWCASE_READ_ONLY);
    }
    await sweepHolds(deps, pacificDate(deps.now()), { invoiceId: id });
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
    if (!inv || !inScope(c.get('user'), inv.batchId)) {
      return problem(c, 404, 'NOT_FOUND', 'No such invoice.');
    }
    const excs = await db.select().from(exceptions).where(eq(exceptions.invoiceId, id));
    const me = c.get('user');
    const lastDecision = (
      await db
        .select()
        .from(decisions)
        .where(eq(decisions.invoiceId, id))
        .orderBy(desc(decisions.createdAt))
        .limit(1)
    )[0];
    const result = decide({
      action: body.action,
      reason: body.reason ?? null,
      expectedStatus: body.expectedStatus,
      invoice: {
        status: inv.status,
        requiredRole: (inv.requiredRole as Role | null) ?? null,
        totalPaise: inv.totalPaise ?? 0,
        holdReason: holdReasonOf(
          inv.status,
          lastDecision?.action ?? undefined,
          excs.filter((e) => (e.status ?? 'open') === 'open').map((e) => e.code ?? ''),
        ),
      },
      exceptions: excs.map((e) => ({
        id: e.id,
        code: e.code ?? '',
        severity: e.severity === 'block' ? 'block' : 'review',
        status: (e.status ?? 'open') as 'open' | 'resolved' | 'waived',
      })),
      actor: await actor(db, me.userId, me.role),
    });
    if (!result.ok) {
      const status =
        result.code === 'FORBIDDEN_ROLE' ? 403 : result.code === 'INVALID_STATE' ? 409 : 400;
      return problem(c, status, result.code, result.message);
    }
    // The status guard makes two reviewers on one invoice safe: the second update finds no row.
    const moved = await c.env.DB.prepare(
      'UPDATE invoices SET status = ?1, updated_at = ?2 WHERE id = ?3 AND status = ?4',
    )
      // A release is routed again below; `exception` only holds the place until that has run.
      .bind(
        result.nextStatus === 'reroute' ? 'exception' : result.nextStatus,
        deps.now(),
        id,
        inv.status,
      )
      .run();
    if ((moved.meta.changes ?? 0) === 0) {
      return problem(c, 409, 'INVALID_STATE', 'The invoice changed while you were deciding.');
    }
    await db.insert(decisions).values({
      id: await detId('dec', crypto.randomUUID()),
      invoiceId: id,
      actorId: me.userId,
      action: body.action,
      reason: body.reason?.trim() || null,
      reviewMs: body.reviewMs,
      createdAt: deps.now(),
    });
    for (const eid of result.waive) {
      await db.update(exceptions).set({ status: 'waived' }).where(eq(exceptions.id, eid));
    }
    // A rejection frees the quantities it was billing, and a waiver changes what counts: the other
    // open invoices on the same PO are evaluated again (PRD T-22).
    // A release is routed on current data (match.ts turns an auto-approval into `ready` and a
    // receipt wait into `exception` for a released invoice, so it is never touchless).
    if (
      result.nextStatus === 'rejected' ||
      result.nextStatus === 'reroute' ||
      result.waive.length > 0
    ) {
      // The decision route publishes the decided invoice's own event below; the re-evaluation
      // speaks only for the other invoices it changes.
      await rerunInvoice(
        {
          ...deps,
          report: (e) => ('invoiceId' in e && e.invoiceId === id ? undefined : deps.report(e)),
        },
        id,
        pacificDate(deps.now()),
      );
    }
    const [after] = await db.select().from(invoices).where(eq(invoices.id, id));
    const finalStatus =
      result.nextStatus === 'reroute' ? (after?.status ?? 'exception') : result.nextStatus;
    const codes = await db
      .select({ code: exceptions.code })
      .from(exceptions)
      .where(eq(exceptions.invoiceId, id));
    await deps.report({
      v: 1,
      type: 'invoice.status',
      invoiceId: id,
      status: finalStatus as InvoiceStatus,
      amountAtRiskPaise: after?.amountAtRiskPaise ?? 0,
      exceptionCodes: [...new Set(codes.map((x) => x.code ?? ''))].filter(Boolean),
    });
    return c.json({ status: finalStatus });
  })

  .post('/:id/reprocess', requireUser, async (c) => {
    const parsed = ReprocessBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success)
      return problem(c, 400, 'VALIDATION_FAILED', 'promptVersion looks like extract.invoice@v4.');
    const version = (parsed.data.promptVersion ?? PROMPT_EXTRACT) as ExtractPrompt;
    if (!REPLAYABLE_EXTRACT_PROMPTS.includes(version)) {
      return problem(
        c,
        400,
        'VALIDATION_FAILED',
        `Unknown extraction prompt. Choose one of ${REPLAYABLE_EXTRACT_PROMPTS.join(', ')}.`,
      );
    }
    const { db } = reviewDeps(c.env);
    const id = c.req.param('id');
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
    if (!inv?.batchId || !inv.docId) return problem(c, 404, 'NOT_FOUND', 'No such invoice.');
    if (await isShowcaseBatch(c.env, inv.batchId)) {
      return problem(c, 403, 'FORBIDDEN_ROLE', SHOWCASE_READ_ONLY);
    }
    if (inv.status === 'approved' || inv.status === 'rejected') {
      return problem(c, 409, 'INVALID_STATE', `A ${inv.status} invoice cannot be reprocessed.`);
    }
    // A version that already has rows for this invoice would be overwritten: the old one stays untouched.
    // A sample or showcase document's rows are shared (decision 0053), so another batch having a
    // version says nothing about this invoice: it is done when the invoice already stands on it.
    const [owning] = await db
      .select({ source: batches.source })
      .from(batches)
      .where(eq(batches.id, inv.batchId));
    const shared = (SHARED_SOURCES as readonly (string | null | undefined)[]).includes(
      owning?.source,
    );
    const [done] = shared
      ? inv.promptVersion === version
        ? [{ id: id }]
        : []
      : await db
          .select({ id: fieldExtractions.id })
          .from(fieldExtractions)
          .where(
            and(eq(fieldExtractions.invoiceId, id), eq(fieldExtractions.promptVersion, version)),
          )
          .limit(1);
    if (done) {
      return problem(
        c,
        409,
        'INVALID_STATE',
        `The invoice already has an extraction from ${version}.`,
      );
    }
    const started = await reprocessStarter(c.env, {
      stage: 'reprocess',
      batchId: inv.batchId,
      invoiceId: id,
      docId: inv.docId,
      promptVersion: version,
    });
    return c.json({ workflowId: started.workflowId, promptVersion: version }, 202);
  })

  .patch('/:id/fields/:name', requireUser, async (c) => {
    const name = c.req.param('name');
    const parsed = FieldFixBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return problem(c, 400, 'VALIDATION_FAILED', 'Send { value, lineNo? }.');
    const isHeader = (HEADER_FIELDS as readonly string[]).includes(name);
    const isLine = (LINE_FIELDS as readonly string[]).includes(name);
    if (!isHeader && !isLine) return problem(c, 400, 'VALIDATION_FAILED', `Unknown field ${name}.`);
    // `hsn` and `description` names exist on lines only; a header field takes no lineNo.
    const lineNo = isHeader ? 0 : (parsed.data.lineNo ?? 0);
    if (isHeader && parsed.data.lineNo !== undefined) {
      return problem(c, 400, 'VALIDATION_FAILED', `${name} is a header field: leave lineNo out.`);
    }
    if (!isHeader && lineNo === 0) {
      return problem(c, 400, 'VALIDATION_FAILED', `${name} is a line field: send lineNo.`);
    }
    const norm = normaliseField(isHeader ? 'header' : 'line', name, parsed.data.value);
    if (norm === null) {
      return problem(c, 400, 'VALIDATION_FAILED', `"${parsed.data.value}" is not a valid ${name}.`);
    }
    const deps = reviewDeps(c.env);
    const { db } = deps;
    const id = c.req.param('id');
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
    if (!inv) return problem(c, 404, 'NOT_FOUND', 'No such invoice.');
    if (await isShowcaseBatch(c.env, inv.batchId)) {
      return problem(c, 403, 'FORBIDDEN_ROLE', SHOWCASE_READ_ONLY);
    }
    if (!OPEN_STATUSES.includes(inv.status)) {
      return problem(c, 409, 'INVALID_STATE', `A ${inv.status} invoice cannot be corrected.`);
    }
    if (lineNo > 0) {
      const [line] = await db
        .select()
        .from(invoiceLines)
        .where(and(eq(invoiceLines.invoiceId, id), eq(invoiceLines.lineNo, lineNo)));
      if (!line) return problem(c, 404, 'NOT_FOUND', `The invoice has no line ${lineNo}.`);
    }
    const me = c.get('user');
    const before = effectiveFields([inv], await loadFieldRows(db, [id])).find(
      (f) => f.lineNo === lineNo && f.field === name,
    );
    const raw = parsed.data.value;
    const now = deps.now();
    // The correction row and a manual extraction row; the old extraction row stays as it was.
    await db.insert(corrections).values({
      id: await detId('cor', crypto.randomUUID()),
      invoiceId: id,
      lineNo,
      field: name,
      oldValue: before?.valueRaw ?? before?.valueNorm ?? null,
      newValue: raw,
      actorId: me.userId,
      createdAt: now,
    });
    const row = {
      id: await manualRowId(id, lineNo, name),
      invoiceId: id,
      lineNo,
      field: name,
      valueRaw: raw,
      valueNorm: String(norm),
      spanIds: '[]',
      page: null,
      bbox: null,
      confidence: 1,
      grounded: 1,
      attempt: 1,
      promptVersion: MANUAL,
    };
    await db
      .insert(fieldExtractions)
      .values(row)
      .onConflictDoUpdate({
        target: [
          fieldExtractions.invoiceId,
          fieldExtractions.lineNo,
          fieldExtractions.field,
          fieldExtractions.promptVersion,
        ],
        set: { valueRaw: raw, valueNorm: String(norm) },
      });
    await applyFieldToRow(db, {
      invoiceId: id,
      lineNo,
      field: name,
      raw,
      norm,
      pepper: c.env.HASH_PEPPER,
      now,
    });
    await rerunInvoice(deps, id, pacificDate(now));
    const detail = await buildDetail(db, new D1BlobStore(c.env.DB), routePolicy, id);
    return c.json(detail);
  });
