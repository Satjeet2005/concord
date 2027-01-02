import { type BatchState, ConcordEvent, emptyCounts } from '@concord/contracts';
import { Agent } from 'agents';
import type { Env } from '../env';
import { pipelineDeps } from '../pipeline/env-deps';
import {
  BatchOrchestrator,
  type Launcher,
  type OrchestratorRecord,
  type OrchestratorStore,
  type Report,
} from '../pipeline/orchestrator';
import { buildBatchState, instanceId, type StageParams } from '../pipeline/stages';
import { createSampleDocuments } from '../sample-batch';
import { laps } from '../timing';
import { agentCallbackParams } from './workflow-params';

const ORCH_KEY = 'orchestrator';
/** Seconds a sample batch may be in processing before the watchdog looks, and again before it fails it. */
const SAMPLE_WATCH_SECONDS = 300;
const UPLOAD_WATCH_SECONDS = 900;
/** The live state is written to storage at most this often (decision 0047). */
const FLUSH_MS = 2000;

/**
 * One BatchAgent per batch: it owns the live state and the WebSocket clients and orders the stages
 * (decision 0035): one ReconcileWorkflow instance per document, then per PO group, then per
 * exception invoice. State holds only counts and per-document steps, never spans or fields (they
 * sync to every client on each change); counts are rebuilt from D1, never incremented.
 */
export class BatchAgent extends Agent<Env, BatchState> {
  override initialState: BatchState = {
    batchId: '',
    status: 'idle',
    docs: {},
    counts: emptyCounts(),
  };

  // Storage writes are the scarce thing on the free plan (100,000 rows a day; decision 0047). Every
  // `setState` is two rows, every Workflow the SDK tracks about ten, every queue item three or four.
  // So: the live state is kept in memory and written at most every FLUSH_MS and at stage ends; the
  // Workflows are started without SDK tracking (the orchestrator record already knows them); reports
  // of ended instances are collected and handled together by one queue item.
  private live: BatchState | null = null;
  private lastFlush = 0;
  private reports: Report[] = [];
  private drainQueued = false;
  private orch: BatchOrchestrator | null = null;
  private watchId: string | null = null;

  private current(): BatchState {
    return this.live ?? this.state;
  }

  /** Persists (and syncs to the clients) the live state: now when forced, else at most every FLUSH_MS. */
  private flush(force: boolean): void {
    if (!this.live) return;
    const now = Date.now();
    if (!force && now - this.lastFlush < FLUSH_MS) return;
    this.lastFlush = now;
    this.setState(this.live);
  }

  private async orchestrator(): Promise<BatchOrchestrator> {
    if (this.orch) return this.orch;
    const deps = await pipelineDeps(this.env, (e) => void this.broadcast(JSON.stringify(e)));
    const launcher: Launcher = {
      launch: async (id, params) => {
        try {
          await this.env.RECONCILE.create({
            id,
            // What `runWorkflow` adds so the instance can call this Agent back; see workflow-params.ts.
            params: { ...params, ...agentCallbackParams(this.name) },
          });
        } catch (e) {
          // A double start finds the existing instance; any other error is real.
          try {
            await this.env.RECONCILE.get(id);
          } catch {
            throw e;
          }
        }
      },
      status: async (id) => {
        try {
          const st = (await (await this.env.RECONCILE.get(id)).status()).status;
          return st === 'complete' ? 'complete' : st === 'errored' ? 'errored' : 'running';
        } catch {
          return 'unknown';
        }
      },
    };
    const store: OrchestratorStore = {
      load: async () => (await this.ctx.storage.get<OrchestratorRecord>(ORCH_KEY)) ?? null,
      save: async (r) => {
        await this.ctx.storage.put(ORCH_KEY, r);
      },
    };
    this.orch = new BatchOrchestrator(deps, launcher, store);
    return this.orch;
  }

  /** Rebuilds the state from D1 into the live copy; `force` writes it now. */
  private async refresh(status: BatchState['status'], force = false): Promise<void> {
    const deps = await pipelineDeps(this.env, () => {});
    this.live = await buildBatchState(deps, this.current().batchId, status);
    this.flush(force);
  }

  /** Starts the batch's ingest instances. A second call finds the stored record and does nothing. */
  async start(batchId: string): Promise<{ workflowId: string; timings: Record<string, number> }> {
    const { lap, out } = laps();
    this.live = { ...this.current(), batchId, status: 'processing' };
    await lap('flush', async () => this.flush(true));
    const orch = await lap('orchestrator', () => this.orchestrator());
    await lap('orch_start', () => orch.start(batchId));
    await lap('refresh', () => this.refresh('processing', true));
    await lap('watch', () => this.watch(batchId, 1));
    return { workflowId: batchId, timings: out };
  }

  /**
   * A sample batch's start (decision 0050): the request has already answered with the batch row and
   * the token, so this only records the job. The documents and the Workflow launches run from the
   * Agent's durable queue in `beginSample`, retried if they fail.
   */
  async startSample(batchId: string): Promise<void> {
    await this.queue(
      'beginSample',
      { batchId },
      { retry: { maxAttempts: 5, baseDelayMs: 500, maxDelayMs: 10_000 } },
    );
  }

  /** Runs from the queue: the sample's document rows, then the same start as any batch. Safe to repeat. */
  async beginSample(p: { batchId: string }): Promise<void> {
    await createSampleDocuments(this.env, p.batchId);
    await this.start(p.batchId);
  }

  /** The one watchdog schedule of the batch; it is removed when the batch ends. */
  private async watch(batchId: string, attempt: number): Promise<void> {
    const sch = await this.schedule(await this.watchSeconds(batchId), 'watchdog', {
      batchId,
      attempt,
    });
    this.watchId = sch.id;
    console.log(JSON.stringify({ ev: 'watchdog_scheduled', batchId, attempt, scheduleId: sch.id }));
  }

  private async unwatch(): Promise<void> {
    if (!this.watchId) {
      console.log(JSON.stringify({ ev: 'watchdog_cancel_skipped', reason: 'no schedule id held' }));
      return;
    }
    const id = this.watchId;
    this.watchId = null;
    const cancelled = await this.cancelSchedule(id).catch(() => false);
    console.log(JSON.stringify({ ev: 'watchdog_cancelled', scheduleId: id, cancelled }));
  }

  /** How long a batch may stay in processing before the watchdog looks (decision 0046). */
  private async watchSeconds(batchId: string): Promise<number> {
    const row = await this.env.DB.prepare('SELECT source FROM batches WHERE id = ?1')
      .bind(batchId)
      .first<{ source: string }>();
    return row?.source === 'sample' || row?.source === 'showcase'
      ? SAMPLE_WATCH_SECONDS
      : UPLOAD_WATCH_SECONDS;
  }

  /**
   * A batch still processing after the first wait gets one resume; if it is still not done after
   * the second wait it is failed with a reason, so it never stays in processing for good.
   */
  async watchdog(p: { batchId: string; attempt: number }): Promise<void> {
    this.watchId = null;
    const orch = await this.orchestrator();
    if (await orch.resume()) {
      await this.refresh('done', true);
      return;
    }
    const row = await this.env.DB.prepare('SELECT status FROM batches WHERE id = ?1')
      .bind(p.batchId)
      .first<{ status: string | null }>();
    if (row?.status === 'done' || row?.status === 'failed') return;
    if (p.attempt === 1) {
      await this.watch(p.batchId, 2);
      return;
    }
    const outcome = await orch.abandon(
      'The batch did not finish in time; a resume did not help. Upload the files again.',
    );
    await this.refresh(outcome === 'done' ? 'done' : 'failed', true);
  }

  /** Starts a reprocess instance (US-11). The id is deterministic, so asking twice finds the first run. */
  async reprocess(
    params: Extract<StageParams, { stage: 'reprocess' }>,
  ): Promise<{ workflowId: string }> {
    const id = instanceId(params);
    if (!this.getWorkflow(id)) {
      try {
        await this.runWorkflow('RECONCILE', params, { id });
      } catch (e) {
        if (!this.getWorkflow(id)) throw e;
      }
    }
    return { workflowId: id };
  }

  /**
   * An invoice event from the REST routes (a decision, a correction, a new receipt): pass it to the
   * connected clients and rebuild the counts from D1, so every open screen agrees.
   */
  async publish(e: ConcordEvent): Promise<void> {
    this.broadcast(JSON.stringify(e));
    if (this.current().batchId) await this.refresh(this.current().status, true);
  }

  /** A step event from an instance: set the document's entry (never increment) and pass it on. */
  override async onWorkflowProgress(_name: string, _id: string, progress: unknown): Promise<void> {
    const parsed = ConcordEvent.safeParse(progress);
    if (!parsed.success) return;
    const e = parsed.data;
    if (e.type === 'step') {
      const cur = this.current();
      const prev = cur.docs[e.docId];
      this.live = {
        ...cur,
        docs: {
          ...cur.docs,
          [e.docId]: {
            kind: prev?.kind ?? null,
            ...((e.invoiceId ?? prev?.invoiceId)
              ? { invoiceId: e.invoiceId ?? prev?.invoiceId }
              : {}),
            step: e.step,
            status: e.status === 'running' ? 'running' : e.status === 'failed' ? 'failed' : 'done',
            ...(e.status === 'failed' && e.summary ? { error: e.summary } : {}),
          } as BatchState['docs'][string],
        },
      };
      this.flush(false);
    }
    // The event itself reaches the clients now; the stored state only follows at the next flush.
    this.broadcast(JSON.stringify(e));
  }

  // An instance's report is collected, not handled in the callback: replayed instances end within
  // a second, and handling each in the request that delivered it nested the next stage's launches
  // inside it until the runtime refused ("Subrequest depth limit exceeded"). One queue item (its
  // own invocation, retried when it fails) handles everything collected so far. A report lost with
  // the Durable Object's memory is settled by the watchdog from the Workflow's own status.
  override async onWorkflowComplete(_name: string, id: string): Promise<void> {
    await this.collect({ id, error: null });
  }

  override async onWorkflowError(_name: string, id: string, error: string): Promise<void> {
    console.log(`batch ${this.current().batchId}: instance ${id} errored: ${error.slice(0, 200)}`);
    await this.collect({ id, error });
  }

  private async collect(r: Report): Promise<void> {
    this.reports.push(r);
    if (this.drainQueued) return;
    this.drainQueued = true;
    await this.queue(
      'drain',
      {},
      { retry: { maxAttempts: 6, baseDelayMs: 500, maxDelayMs: 10_000 } },
    );
  }

  /** Runs from the queue: every report collected so far, then one refresh. */
  async drain(): Promise<void> {
    this.drainQueued = false;
    const batch = this.reports.splice(0);
    if (batch.length === 0) return;
    try {
      const orch = await this.orchestrator();
      await orch.onInstancesDone(batch);
      const rec = await this.ctx.storage.get<OrchestratorRecord>(ORCH_KEY);
      const done = rec?.stage === 'done';
      await this.refresh(done ? 'done' : 'processing', done);
      if (done) await this.unwatch();
    } catch (e) {
      // Keep them for the queue's retry of this item.
      this.reports.unshift(...batch);
      this.drainQueued = true;
      throw e;
    }
  }
}
