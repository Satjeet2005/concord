import { pacificDate } from '@concord/core';
import { eq } from 'drizzle-orm';
import { documents } from '../db/schema';
import {
  type ExplainItem,
  finalizeBatch,
  instanceId,
  planExplainStage,
  planMatchStage,
  type StageParams,
} from './stages';
import { failStep, sweepHolds } from './steps';
import type { PipelineDeps } from './types';

export type Stage = 'ingest' | 'match' | 'explain' | 'done';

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

export interface OrchestratorStore {
  load(): Promise<OrchestratorRecord | null>;
  save(r: OrchestratorRecord): Promise<void>;
}

export interface Launcher {
  /** Starts one Workflow instance. Starting an id that already exists must be harmless. */
  launch(id: string, params: StageParams): Promise<void>;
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

  /** Moves on when a stage has nothing pending (an advance that threw can be retried by calling this). */
  async resume(): Promise<void> {
    const rec = await this.store.load();
    if (rec && rec.stage !== 'done' && rec.pending.length === 0) await this.advance(rec);
  }

  /** An instance ended. `error` is set when it errored; null when it completed. */
  async onInstanceDone(id: string, error: string | null): Promise<void> {
    const rec = await this.store.load();
    if (!rec || rec.stage === 'done') return;
    if (!rec.pending.includes(id)) {
      // A report the orchestrator has already counted. When the work it triggered threw (the next
      // stage's planning or a launch), the Workflow repeats this report: finish that work.
      await this.redrive(rec);
      return;
    }
    rec.pending = rec.pending.filter((p) => p !== id);
    if (error !== null) {
      rec.failed[id] = error.slice(0, 200);
      await this.recordFailure(rec, id);
    }
    await this.store.save(rec);
    if (rec.pending.length === 0) await this.advance(rec);
  }

  /** Repeats what a stage change may have left undone: the advance, or the start of pending instances. */
  private async redrive(rec: OrchestratorRecord): Promise<void> {
    if (rec.pending.length === 0) return this.advance(rec);
    for (const id of rec.pending) {
      const params = rec.params?.[id];
      if (params) await this.launcher.launch(id, params);
    }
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
    for (const p of params) await this.launcher.launch(instanceId(p), p);
    if (params.length === 0) await this.advance(rec);
  }
}
