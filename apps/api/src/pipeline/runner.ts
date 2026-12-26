import { type BatchState, type DocState, recount, type StepName } from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { and, eq, inArray } from 'drizzle-orm';
import { batches, documents, invoices } from '../db/schema';
import { isCpuLimitError } from '../parse/parse-document';
import { explainInvoice } from './explain';
import { matchGroup, planMatch } from './match';
import { classifyStep, extractStep, failStep, parseStep, sweepHolds } from './steps';
import { isFailed, type PipelineDeps, type StepRunner } from './types';

/** Documents processed at once. The model's requests-per-minute throttle paces the extract calls. */
export const DOC_CONCURRENCY = 5;
/** Agent calls at once; each is a short tool loop, and the throttle paces the requests. */
export const EXPLAIN_CONCURRENCY = 3;

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'unknown error');

async function pool<T>(items: readonly T[], size: number, fn: (x: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++] as T;
        await fn(item);
      }
    }),
  );
}

/**
 * One batch, start to finish. Step names are deterministic (`parse:{docId}`) so a retried or
 * replayed Workflow resumes in place; every step returns keys and counts, never spans.
 *
 * Plan (decision 0029): load-batch, sweep-holds, then per document `parse`, `classify` and, for an
 * invoice, `extract` (grounding runs inside it), then `finalize`. Validate, match and route are
 * T-19. Parse runs before classify, which reads page-1 text, so a document is not parsed twice.
 */
export async function reconcileBatch(
  deps: PipelineDeps,
  step: StepRunner,
  batchId: string,
): Promise<BatchState> {
  const docIds = await step.do('load-batch', { kind: 'pure' }, async () => {
    const rows = await deps.db.select().from(documents).where(eq(documents.batchId, batchId));
    return rows.map((r) => r.id).sort();
  });
  const state: BatchState = {
    batchId,
    status: 'processing',
    docs: Object.fromEntries(
      docIds.map((id): [string, DocState] => [
        id,
        { kind: null, step: 'parse', status: 'pending' },
      ]),
    ),
    counts: recount({}, {}),
  };

  await step.do('sweep-holds', { kind: 'pure' }, () =>
    sweepHolds(deps, pacificDate(deps.now()), { batchId }),
  );

  const emit = async (
    docId: string,
    name: StepName,
    status: 'running' | 'done' | 'failed',
    extra: { ms?: number; summary?: string; invoiceId?: string } = {},
  ) => {
    const d = state.docs[docId];
    if (d) {
      d.step = name;
      d.status = status === 'running' ? 'running' : status === 'failed' ? 'failed' : 'done';
      if (extra.invoiceId) d.invoiceId = extra.invoiceId;
    }
    await deps.report({
      v: 1,
      type: 'step',
      docId,
      step: name,
      status,
      ...(extra.ms === undefined ? {} : { ms: extra.ms }),
      ...(extra.summary ? { summary: extra.summary } : {}),
      ...(extra.invoiceId ? { invoiceId: extra.invoiceId } : {}),
    });
  };

  await pool(docIds, DOC_CONCURRENCY, async (docId) => {
    const timed = async <T>(
      name: StepName,
      opts: { kind: 'llm' | 'pure' },
      fn: () => Promise<T>,
    ): Promise<T> => {
      await emit(docId, name, 'running');
      const t0 = deps.now();
      const r = await step.do(`${name}:${docId}`, opts, fn);
      const ms = Math.max(0, deps.now() - t0);
      await emit(docId, name, isFailed(r) ? 'failed' : 'done', {
        ms,
        ...(isFailed(r) ? { summary: r.failed } : {}),
      });
      return r;
    };
    try {
      const parsed = await timed('parse', { kind: 'pure' }, () => parseStep(deps, docId));
      if (isFailed(parsed)) return;
      const cls = await timed('classify', { kind: 'llm' }, () => classifyStep(deps, docId));
      if (state.docs[docId]) (state.docs[docId] as DocState).kind = cls.kind;
      if (cls.kind === 'unknown') {
        await step.do(`fail:${docId}`, { kind: 'pure' }, () =>
          failStep(deps, docId, 'UNKNOWN_DOCUMENT', 'classify'),
        );
        await emit(docId, 'classify', 'failed', { summary: 'UNKNOWN_DOCUMENT' });
        return;
      }
      if (cls.kind !== 'invoice') return;
      const ex = await timed('extract', { kind: 'llm' }, () => extractStep(deps, docId));
      if (!isFailed(ex)) await emit(docId, 'ground', 'done', { invoiceId: ex.invoiceId });
    } catch (e) {
      // A step that threw on every attempt: expected failures return `{ failed }`, so this is a
      // crash. A CPU-limit kill is named, and only now that the step's retries are exhausted.
      const reason = isCpuLimitError(e) ? 'PARSE_CPU_LIMIT' : 'STEP_FAILED';
      const at = (state.docs[docId]?.step ?? 'parse') as StepName;
      await step.do(`fail:${docId}`, { kind: 'pure' }, () =>
        failStep(
          deps,
          docId,
          at === 'parse' ? reason : 'STEP_FAILED',
          at,
          errText(e).slice(0, 200),
        ),
      );
      await emit(docId, at, 'failed', { summary: reason });
    }
  });

  // Invoices that share a PO are evaluated together, one group per step; the groups run in parallel.
  const groups = await step.do('plan-match', { kind: 'pure' }, () => planMatch(deps, batchId));
  const asOf = pacificDate(deps.now());
  await pool(groups, DOC_CONCURRENCY, async (key) => {
    try {
      const r = await step.do(`match:${key}`, { kind: 'pure' }, () => matchGroup(deps, key, asOf));
      for (const docId of r.docIds) {
        await emit(docId, 'match', 'done');
        await emit(docId, 'route', 'done');
      }
    } catch (e) {
      console.log(`match ${key}: failed after retries: ${errText(e).slice(0, 200)}`);
      throw e;
    }
  });

  // The agent explains after routing has decided; it cannot change a status (PRD "Exception agent").
  const toExplain = await step.do('plan-explain', { kind: 'pure' }, async () => {
    const rows = await deps.db
      .select()
      .from(invoices)
      .where(
        and(eq(invoices.batchId, batchId), inArray(invoices.status, ['exception', 'on_hold'])),
      );
    return rows
      .map((r) => ({ invoiceId: r.id, docId: r.docId ?? '' }))
      .sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  });
  await pool(toExplain, EXPLAIN_CONCURRENCY, async ({ invoiceId, docId }) => {
    try {
      await emit(docId, 'explain', 'running');
      const r = await step.do(`explain:${invoiceId}`, { kind: 'llm' }, () =>
        explainInvoice(deps, invoiceId),
      );
      await emit(docId, 'explain', 'done', { summary: r.fallback ? 'template' : 'verified' });
    } catch (e) {
      // An explanation is never worth failing the batch: the exception and its status are already stored.
      console.log(`explain ${invoiceId}: failed after retries: ${errText(e).slice(0, 200)}`);
      await emit(docId, 'explain', 'done', { summary: 'explanation failed' });
    }
  });

  return step.do('finalize', { kind: 'pure' }, async () => {
    const rows = await deps.db.select().from(invoices).where(eq(invoices.batchId, batchId));
    const status: Record<string, string> = {};
    for (const r of rows) {
      status[r.id] = r.status;
    }
    for (const r of rows) {
      const doc = r.docId ? state.docs[r.docId] : undefined;
      if (doc) {
        doc.invoiceId = r.id;
        if (r.status === 'failed') doc.status = 'failed';
      }
    }
    state.counts = recount(state.docs, status);
    state.status = 'done';
    await deps.db
      .update(batches)
      .set({ status: 'done', completedAt: deps.now() })
      .where(eq(batches.id, batchId));
    await deps.report({ v: 1, type: 'batch.done', counts: state.counts });
    return state;
  });
}
