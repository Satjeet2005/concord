import { pacificDate } from '@concord/core';
import { and, eq, inArray } from 'drizzle-orm';
import { documents, invoices } from '../db/schema';
import {
  type ExplainItem,
  failBatch,
  finalizeBatch,
  instanceId,
  planExplainStage,
  planMatchStage,
  type StageParams,
} from './stages';
import { failStep, sweepHolds } from './steps';
import type { PipelineDeps } from './types';

export type Stage = 'ingest' | 'match' | 'explain' | 'done';

/** Workflow instances started at the same time (decision 0051). Workers keep at most 6 connections open. */
export const LAUNCH_CONCURRENCY = 6;

/** Runs `fn` over `items`, at most `limit` at a time, starting them in order. */
async function inPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** What the orchestrator persists between events (the BatchAgent keeps it in Durable Object storage). */
export interface OrchestratorRecord {
  batchId: string;
  stage: Stage;
  /** Instance ids started for the current stage and not yet finished. */
  pending: string[];
  /** Instances that ended in an error, by id, with the stage they belonged to. */
  failed: Record<string, string>;
  /** The parameters of the pending instances, so a lost start can be repeated (absent in older records). */
  params?: Record<string, StageParams>;
}

/** One instance's end: `error` is null when it completed. */
export interface Report {
  id: string;
  error: string | null;
}

export interface OrchestratorStore {
  load(): Promise<OrchestratorRecord | null>;
  save(r: OrchestratorRecord): Promise<void>;
}

export interface Launcher {
  /** Starts one Workflow instance. Starting an id that already exists must be harmless. */
  launch(id: string, params: StageParams): Promise<void>;
  /** The Workflow's own view of an instance, when it can be asked: a report may have been lost. */
  status?(
    id: string,
  ):
    | Promise<'running' | 'complete' | 'errored' | 'unknown'>
    | 'running'
    | 'complete'
    | 'errored'
    | 'unknown';
}

/**
 * Runs a batch as stages of Workflow instances (decision 0035). It starts every ingest instance,
 * starts the match instances once each ingest instance has finished or failed, then the explain
 * instances, then finalises. One failed instance never blocks the others: a failure is recorded
 * and counted as finished. Every method is safe to call twice with the same event.
 */
export class BatchOrchestrator {
  constructor(
    private readonly deps: PipelineDeps,
    private readonly launcher: Launcher,
    private readonly store: OrchestratorStore,
  ) {}

  async start(batchId: string): Promise<void> {
    if (await this.store.load()) return;
    await sweepHolds(this.deps, pacificDate(this.deps.now()), { batchId });
    const rows = await this.deps.db.select().from(documents).where(eq(documents.batchId, batchId));
    const params = rows
      .map((r): StageParams => ({ stage: 'ingest', batchId, docId: r.id }))
      .sort((a, b) => instanceId(a).localeCompare(instanceId(b)));
    await this.enter({ batchId, stage: 'ingest', pending: [], failed: {} }, 'ingest', params);
  }

  /**
   * Moves on when a stage has nothing pending (an advance that threw can be retried by calling
   * this). It also settles instances the Workflow says have ended whose report never arrived, and
   * starts pending ones again (starting an existing id is harmless). Returns whether the batch is done.
   */
  async resume(): Promise<boolean> {
    let rec = await this.store.load();
    if (!rec) return false;
    for (const id of [...rec.pending]) {
      const st = await this.launcher.status?.(id);
      if (st === 'complete') await this.onInstanceDone(id, null);
      else if (st === 'errored') await this.onInstanceDone(id, 'workflow ended in error');
    }
    rec = await this.store.load();
    if (rec && rec.stage !== 'done') await this.redrive(rec);
    return ((await this.store.load())?.stage ?? 'ingest') === 'done';
  }

  /**
   * The watchdog's last resort (decision 0046): the batch did not finish and a resume did not help.
   * Documents still waiting at ingest or match fail with `reason`, which the UI shows on the
   * document; the batch is `failed`. A batch that only lacks explanations is finished as `done`:
   * the template sentence reads in their place (decision 0037), so nothing is wrong with its routing.
   */
  async abandon(reason: string): Promise<'failed' | 'done' | 'none'> {
    const rec = await this.store.load();
    if (!rec || rec.stage === 'done') return 'none';
    const detail = reason.slice(0, 300);
    if (rec.stage === 'explain') {
      rec.stage = 'done';
      await this.store.save(rec);
      await finalizeBatch(this.deps, rec.batchId);
      return 'done';
    }
    let docIds: string[];
    if (rec.stage === 'ingest') {
      docIds = rec.pending
        .filter((p) => p.startsWith('ingest-'))
        .map((p) => p.slice('ingest-'.length));
    } else {
      const rows = await this.deps.db
        .select({ docId: invoices.docId })
        .from(invoices)
        .where(and(eq(invoices.batchId, rec.batchId), inArray(invoices.status, ['extracted'])));
      docIds = rows.map((r) => r.docId ?? '').filter(Boolean);
    }
    for (const docId of docIds)
      await failStep(this.deps, docId, 'WATCHDOG_TIMEOUT', rec.stage, detail);
    rec.stage = 'done';
    rec.pending = [];
    await this.store.save(rec);
    await failBatch(this.deps, rec.batchId);
    return 'failed';
  }

  /** An instance ended. `error` is set when it errored; null when it completed. */
  async onInstanceDone(id: string, error: string | null): Promise<void> {
    await this.onInstancesDone([{ id, error }]);
  }

  /**
   * Several instances ended: one write of the record and at most one advance, however many
   * reports there are (decision 0047). A report already counted finishes what it triggered.
   */
  async onInstancesDone(reports: Report[]): Promise<void> {
    const rec = await this.store.load();
    if (!rec || rec.stage === 'done') return;
    let counted = false;
    for (const { id, error } of reports) {
      if (!rec.pending.includes(id)) continue;
      counted = true;
      rec.pending = rec.pending.filter((p) => p !== id);
      if (error !== null) {
        rec.failed[id] = error.slice(0, 200);
        await this.recordFailure(rec, id);
      }
    }
    if (!counted) {
      // A report the orchestrator has already counted. When the work it triggered threw (the next
      // stage's planning or a launch), the Workflow repeats this report: finish that work.
      await this.redrive(rec);
      return;
    }
    await this.store.save(rec);
    if (rec.pending.length === 0) await this.advance(rec);
  }

  /** Repeats what a stage change may have left undone: the advance, or the start of pending instances. */
  private async redrive(rec: OrchestratorRecord): Promise<void> {
    if (rec.pending.length === 0) return this.advance(rec);
    await this.launchAll(
      rec.pending.flatMap((id) => (rec.params?.[id] ? [{ id, params: rec.params[id] }] : [])),
    );
  }

  /**
   * Starts instances, at most LAUNCH_CONCURRENCY at a time (order does not matter: the next stage
   * waits for every instance of this one, and model calls share one limiter). A launch that fails
   * is tried once more (starting an existing id is harmless); if it fails again only that instance
   * is failed, as if it had errored, and the others go on.
   */
  private async launchAll(items: { id: string; params: StageParams }[]): Promise<void> {
    const failed: Report[] = [];
    await inPool(items, LAUNCH_CONCURRENCY, async ({ id, params }) => {
      try {
        await this.launcher.launch(id, params);
      } catch {
        try {
          await this.launcher.launch(id, params);
        } catch (e) {
          failed.push({
            id,
            error: `launch failed: ${e instanceof Error ? e.message : String(e)}`,
          });
        }
      }
    });
    if (failed.length > 0) await this.onInstancesDone(failed);
  }

  private async recordFailure(rec: OrchestratorRecord, id: string): Promise<void> {
    // An ingest instance that errored leaves its document failed; the other stages keep their stored rows.
    if (rec.stage === 'ingest' && id.startsWith('ingest-')) {
      await failStep(
        this.deps,
        id.slice('ingest-'.length),
        'STEP_FAILED',
        'ingest',
        rec.failed[id],
      );
    }
  }

  private async advance(rec: OrchestratorRecord): Promise<void> {
    if (rec.stage === 'ingest') {
      const keys = await planMatchStage(this.deps, rec.batchId);
      const params = keys.map(
        (key): StageParams => ({ stage: 'match', batchId: rec.batchId, key }),
      );
      await this.enter(rec, 'match', params);
    } else if (rec.stage === 'match') {
      const items = await planExplainStage(this.deps, rec.batchId);
      const params = items.map(
        (i: ExplainItem): StageParams => ({ stage: 'explain', batchId: rec.batchId, ...i }),
      );
      await this.enter(rec, 'explain', params);
    } else if (rec.stage === 'explain') {
      rec.stage = 'done';
      await this.store.save(rec);
      await finalizeBatch(this.deps, rec.batchId);
    }
  }

  private async enter(rec: OrchestratorRecord, stage: Stage, params: StageParams[]): Promise<void> {
    rec.stage = stage;
    rec.pending = params.map(instanceId);
    rec.params = Object.fromEntries(params.map((p) => [instanceId(p), p]));
    await this.store.save(rec);
    await this.launchAll(params.map((p) => ({ id: instanceId(p), params: p })));
    if (params.length === 0) await this.advance(rec);
  }
}
