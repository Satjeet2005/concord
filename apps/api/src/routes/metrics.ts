import {
  EXCEPTION_CODES,
  type ExceptionCode,
  MetricsQuery,
  type MetricsSummary,
} from '@concord/contracts';
import { pacificDate, percentile } from '@concord/core';
import { inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { requireUserOrVisitor, type UserVars } from '../auth';
import { inChunks, makeDb } from '../db/client';
import { batches, corrections, decisions, exceptions, invoices, llmCalls } from '../db/schema';
import { problem } from '../problem';

const FINAL = new Set(['ready', 'exception', 'on_hold', 'approved']);

/**
 * `GET /v1/metrics/summary`: the PRD impact table, computed from rows, never from a model. A visitor
 * token is forced to its own sample batch (decision 0049); a normal token keeps `?batchId` or the window.
 */
export const metricsRoutes = new Hono<UserVars>().get(
  '/summary',
  requireUserOrVisitor,
  async (c) => {
    const q = MetricsQuery.safeParse(c.req.query());
    if (!q.success) {
      return problem(c, 400, 'VALIDATION_FAILED', 'Use batchId, or from and to as YYYY-MM-DD.');
    }
    const { from, to } = q.data;
    // A visitor token sees its own batch only, whatever it asks for: never a window across batches.
    const batchId = c.get('user').batchId ?? q.data.batchId;
    const db = makeDb(c.env.DB);
    const inWindow = (at: number | null) => {
      const day = pacificDate(at ?? 0);
      return (!from || day >= from) && (!to || day <= to);
    };

    const allInvoices = await db.select().from(invoices);
    const rows = allInvoices.filter((i) =>
      batchId ? i.batchId === batchId : inWindow(i.createdAt),
    );
    const ids = rows.map((r) => r.id);
    const byInvoice = async <T extends { invoiceId: string | null }>(
      read: (slice: string[]) => Promise<T[]>,
    ) => inChunks(ids, read);
    const excs = await byInvoice((s) =>
      db.select().from(exceptions).where(inArray(exceptions.invoiceId, s)),
    );
    const decs = await byInvoice((s) =>
      db.select().from(decisions).where(inArray(decisions.invoiceId, s)),
    );
    const fixes = await byInvoice((s) =>
      db.select().from(corrections).where(inArray(corrections.invoiceId, s)),
    );
    const withExc = new Set(excs.map((e) => e.invoiceId));
    const withFix = new Set(fixes.map((f) => f.invoiceId));
    // A released invoice was stopped by a person: never touchless (decision 0042).
    const withRelease = new Set(decs.filter((d) => d.action === 'release').map((d) => d.invoiceId));
    const humanTouched = new Set([
      ...fixes.map((f) => f.invoiceId),
      ...decs.filter((d) => d.actorId !== 'system:policy').map((d) => d.invoiceId),
    ]);

    const touchless = rows.filter(
      (r) =>
        (r.status === 'ready' || r.status === 'approved') &&
        !withExc.has(r.id) &&
        !withFix.has(r.id) &&
        !withRelease.has(r.id),
    ).length;

    const counts = new Map<string, number>();
    for (const e of excs) counts.set(e.code ?? '', (counts.get(e.code ?? '') ?? 0) + 1);
    const exceptionsByCode = EXCEPTION_CODES.filter((code) => counts.has(code))
      .map((code) => ({ code: code as ExceptionCode, count: counts.get(code) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

    const credited = new Set(
      decs.filter((d) => d.action === 'request_credit_note').map((d) => d.invoiceId),
    );
    const caught = rows
      .filter((r) => r.status === 'rejected' || credited.has(r.id))
      .reduce((n, r) => n + (r.amountAtRiskPaise ?? 0), 0);

    const calls = (await db.select().from(llmCalls)).filter((l) =>
      batchId ? l.batchId === batchId : inWindow(l.createdAt),
    );
    const sum = (f: (l: (typeof calls)[number]) => number | null) =>
      calls.reduce((n, l) => n + (f(l) ?? 0), 0);
    const billed = sum((l) => l.costMicroUsd);
    const equiv = sum((l) => l.paidEquivMicroUsd);

    const start = new Map((await db.select().from(batches)).map((b) => [b.id, b.createdAt]));
    const latencies = rows
      .filter(
        (r) => FINAL.has(r.status) && !humanTouched.has(r.id) && r.batchId && start.has(r.batchId),
      )
      .map((r) => r.updatedAt - (start.get(r.batchId ?? '') ?? r.updatedAt))
      .filter((ms) => ms >= 0);

    const n = rows.length;
    const body: MetricsSummary = {
      window: { batchId: batchId ?? null, from: from ?? null, to: to ?? null, invoices: n },
      touchless: { count: touchless, rate: n === 0 ? null : touchless / n },
      exceptionsByCode,
      amountAtRiskCaughtPaise: caught,
      cost: {
        llmCalls: calls.length,
        inputTokens: sum((l) => l.inputTokens),
        outputTokens: sum((l) => l.outputTokens),
        billedMicroUsd: billed,
        paidEquivMicroUsd: equiv,
        billedPerInvoiceUsd: n === 0 ? null : billed / n / 1e6,
        paidEquivPerInvoiceUsd: n === 0 ? null : equiv / n / 1e6,
      },
      latencyMs: {
        p50: percentile(latencies, 50),
        p95: percentile(latencies, 95),
        samples: latencies.length,
      },
    };
    return c.json(body);
  },
);
