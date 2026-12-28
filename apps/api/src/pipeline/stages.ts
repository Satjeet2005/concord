import { type BatchState, type DocState, recount, type StepName } from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { and, eq, inArray } from 'drizzle-orm';
import { inChunks } from '../db/client';
import { batches, documents, exceptions, invoiceFailures, invoices } from '../db/schema';
import type { ExtractPrompt } from '../extract/extract-invoice';
import { isTransientQuota } from '../llm';
import { isCpuLimitError } from '../parse/parse-document';
import { explainInvoice } from './explain';
import { matchGroup, planMatch } from './match';
import { rerunInvoice } from './rerun';
import { classifyStep, extractStep, failStep, parseStep, reprocessExtractStep } from './steps';
import { isFailed, type PipelineDeps, type StepRunner } from './types';

/**
 * The pipeline in stages, one Workflow instance each (decision 0035): `ingest` per document,
 * `match` per PO group, `explain` per exception invoice. The Free plan allows 50 external and
 * 1,000 Cloudflare-service subrequests per instance, so a whole batch cannot share one.
 */
export type StageParams =
  | { stage: 'ingest'; batchId: string; docId: string }
  | { stage: 'match'; batchId: string; key: string }
  | { stage: 'explain'; batchId: string; invoiceId: string; docId: string; templateOnly?: boolean }
  /** US-11: extract one document again with another prompt version, then evaluate its group. */
  | {
      stage: 'reprocess';
      batchId: string;
      invoiceId: string;
      docId: string;
      promptVersion: ExtractPrompt;
    };

/** Workflow instance ids allow letters, digits, `_` and `-` only, so `po:x` becomes `po-x`. */
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '-');
export const instanceId = (p: StageParams): string =>
  p.stage === 'ingest'
    ? `ingest-${p.docId}`
    : p.stage === 'match'
      ? `match-${p.batchId}-${safe(p.key)}`
      : p.stage === 'reprocess'
        ? `reprocess-${p.docId}-${safe(p.promptVersion)}`
        : `explain-${p.invoiceId}`;

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'unknown error');

const emitter =
  (deps: PipelineDeps) =>
  async (
    docId: string,
    name: StepName,
    status: 'running' | 'done' | 'failed',
    extra: { ms?: number; summary?: string; invoiceId?: string } = {},
  ) => {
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

/** parse, classify, extract (grounding inside it) for one document. A failure is stored, never thrown. */
export async function ingestDoc(
  deps: PipelineDeps,
  step: StepRunner,
  docId: string,
): Promise<void> {
  const emit = emitter(deps);
  let at: StepName = 'parse';
  const timed = async <T>(
    name: StepName,
    opts: { kind: 'llm' | 'pure' },
    fn: () => Promise<T>,
  ): Promise<T> => {
    at = name;
    await emit(docId, name, 'running');
    const t0 = deps.now();
    const r = await step.do(`${name}:${docId}`, opts, fn);
    await emit(docId, name, isFailed(r) ? 'failed' : 'done', {
      ms: Math.max(0, deps.now() - t0),
      ...(isFailed(r) ? { summary: r.failed } : {}),
    });
    return r;
  };
  try {
    const parsed = await timed('parse', { kind: 'pure' }, () => parseStep(deps, docId));
    if (isFailed(parsed)) return;
    const cls = await timed('classify', { kind: 'llm' }, () => classifyStep(deps, docId));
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
    // A 429 that outlasted every retry is the provider's quota, not a bug of ours.
    const reason = isCpuLimitError(e)
      ? 'PARSE_CPU_LIMIT'
      : isTransientQuota(e)
        ? 'PROVIDER_QUOTA'
        : 'STEP_FAILED';
    await step.do(`fail:${docId}`, { kind: 'pure' }, () =>
      failStep(
        deps,
        docId,
        at === 'parse' || reason === 'PROVIDER_QUOTA' ? reason : 'STEP_FAILED',
        at,
        errText(e).slice(0, 400),
      ),
    );
    await emit(docId, at, 'failed', { summary: reason });
  }
}

/** Invoices that share a PO are evaluated together. Returns the group keys. */
export function planMatchStage(deps: PipelineDeps, batchId: string): Promise<string[]> {
  return planMatch(deps, batchId);
}

export async function matchStage(deps: PipelineDeps, step: StepRunner, key: string): Promise<void> {
  const emit = emitter(deps);
  const asOf = pacificDate(deps.now());
  const r = await step.do(`match:${key}`, { kind: 'pure' }, () => matchGroup(deps, key, asOf));
  for (const docId of r.docIds) {
    await emit(docId, 'match', 'done');
    await emit(docId, 'route', 'done');
  }
}

export type ExplainItem = { invoiceId: string; docId: string; templateOnly?: boolean };

/** Greedy: each pick adds the most exception codes not yet covered (ties by id). */
async function pickCoveringCodes(
  deps: PipelineDeps,
  all: ExplainItem[],
  limit: number,
): Promise<ExplainItem[]> {
  const rows = await deps.db
    .select()
    .from(exceptions)
    .where(
      inArray(
        exceptions.invoiceId,
        all.map((a) => a.invoiceId),
      ),
    );
  const codes = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = codes.get(r.invoiceId ?? '') ?? new Set<string>();
    set.add(r.code ?? '');
    codes.set(r.invoiceId ?? '', set);
  }
  const covered = new Set<string>();
  const chosen: ExplainItem[] = [];
  const left = [...all];
  while (chosen.length < limit && left.length > 0) {
    let best = 0;
    let bestGain = -1;
    left.forEach((c, i) => {
      const gain = [...(codes.get(c.invoiceId) ?? [])].filter((x) => !covered.has(x)).length;
      if (gain > bestGain) {
        best = i;
        bestGain = gain;
      }
    });
    const [pick] = left.splice(best, 1);
    if (!pick) break;
    for (const x of codes.get(pick.invoiceId) ?? []) covered.add(x);
    chosen.push(pick);
  }
  return chosen;
}

/** The invoices the agent explains. Past `explainLimit`, the rest get templates only. */
export async function planExplainStage(
  deps: PipelineDeps,
  batchId: string,
): Promise<ExplainItem[]> {
  const rows = await deps.db
    .select()
    .from(invoices)
    .where(and(eq(invoices.batchId, batchId), inArray(invoices.status, ['exception', 'on_hold'])));
  const all = rows
    .map((r) => ({ invoiceId: r.id, docId: r.docId ?? '' }))
    .sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  if (deps.explainLimit === undefined || all.length <= deps.explainLimit) return all;
  const chosen = await pickCoveringCodes(deps, all, deps.explainLimit);
  const ids = new Set(chosen.map((c) => c.invoiceId));
  return [
    ...chosen,
    ...all.filter((a) => !ids.has(a.invoiceId)).map((a) => ({ ...a, templateOnly: true })),
  ];
}

export async function explainStage(
  deps: PipelineDeps,
  step: StepRunner,
  item: ExplainItem,
): Promise<void> {
  const emit = emitter(deps);
  const { invoiceId, docId } = item;
  const templateOnly = item.templateOnly === true;
  try {
    await emit(docId, 'explain', 'running');
    let r: Awaited<ReturnType<typeof explainInvoice>>;
    try {
      r = await step.do(`explain:${invoiceId}`, { kind: templateOnly ? 'pure' : 'llm' }, () =>
        explainInvoice(deps, invoiceId, { templatesOnly: templateOnly }),
      );
    } catch (e) {
      // Every retry of a 429 that may pass is used up: the template, marked with the reason.
      if (!isTransientQuota(e)) throw e;
      r = await step.do(`explain-template:${invoiceId}`, { kind: 'pure' }, () =>
        explainInvoice(deps, invoiceId, { templatesOnly: true, reason: 'QUOTA' }),
      );
    }
    await emit(docId, 'explain', 'done', {
      summary: r.fallback ? `template${r.reason ? ` (${r.reason})` : ''}` : 'verified',
    });
  } catch (e) {
    // An explanation is never worth failing the batch: the exception and its status are already stored.
    console.log(`explain ${invoiceId}: failed after retries: ${errText(e).slice(0, 200)}`);
    await emit(docId, 'explain', 'done', { summary: 'explanation failed' });
  }
}

/** The batch's state rebuilt from D1. Counts are recomputed here, never incremented. */
export async function buildBatchState(
  deps: PipelineDeps,
  batchId: string,
  status: BatchState['status'],
): Promise<BatchState> {
  const docRows = await deps.db.select().from(documents).where(eq(documents.batchId, batchId));
  const invRows = await deps.db.select().from(invoices).where(eq(invoices.batchId, batchId));
  const failRows = await inChunks(
    invRows.map((i) => i.id),
    (part) =>
      deps.db.select().from(invoiceFailures).where(inArray(invoiceFailures.invoiceId, part)),
  );
  const failed = new Map(failRows.map((f) => [f.invoiceId, f]));
  const byDoc = new Map(invRows.map((i) => [i.docId ?? '', i]));
  const docs: Record<string, DocState> = {};
  for (const d of docRows) {
    const inv = byDoc.get(d.id);
    const fail = failed.get(d.id) ?? (inv ? failed.get(inv.id) : undefined);
    docs[d.id] = {
      kind: (d.kind as DocState['kind']) ?? null,
      ...(inv ? { invoiceId: inv.id } : {}),
      step: inv ? 'route' : 'parse',
      status: fail || inv?.status === 'failed' ? 'failed' : 'done',
      ...(fail?.reason ? { error: fail.reason } : {}),
    };
  }
  const statuses = Object.fromEntries(invRows.map((i) => [i.id, i.status]));
  return { batchId, status, docs, counts: recount(docs, statuses) };
}

/** The batch ended without finishing its stages (the watchdog): status `failed`, counts as they stand. */
export async function failBatch(deps: PipelineDeps, batchId: string): Promise<BatchState> {
  const state = await buildBatchState(deps, batchId, 'failed');
  await deps.db
    .update(batches)
    .set({ status: 'failed', completedAt: deps.now() })
    .where(eq(batches.id, batchId));
  await deps.report({ v: 1, type: 'batch.done', counts: state.counts });
  return state;
}

export async function finalizeBatch(deps: PipelineDeps, batchId: string): Promise<BatchState> {
  const state = await buildBatchState(deps, batchId, 'done');
  await deps.db
    .update(batches)
    .set({ status: 'done', completedAt: deps.now() })
    .where(eq(batches.id, batchId));
  await deps.report({ v: 1, type: 'batch.done', counts: state.counts });
  return state;
}

/**
 * `reprocess`: one instance per (document, prompt version). Extract again under the new version,
 * then validate, match and route that invoice's group. Explanations are not regenerated: facts that
 * changed lose their stored sentence and the template reads in its place, so a replay costs the
 * extraction requests only.
 */
export async function reprocessStage(
  deps: PipelineDeps,
  step: StepRunner,
  p: Extract<StageParams, { stage: 'reprocess' }>,
): Promise<{ failed?: string }> {
  const ex = await step.do(`reprocess-extract:${p.docId}:${p.promptVersion}`, { kind: 'llm' }, () =>
    reprocessExtractStep(deps, p.docId, p.promptVersion),
  );
  if (isFailed(ex)) return { failed: ex.failed };
  await step.do(`reprocess-match:${p.invoiceId}`, { kind: 'pure' }, async () => {
    await rerunInvoice(deps, p.invoiceId, pacificDate(deps.now()));
    return { ok: true };
  });
  return {};
}
