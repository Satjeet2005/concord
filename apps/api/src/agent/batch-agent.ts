import { type BatchState, ConcordEvent, emptyCounts } from '@concord/contracts';
import { Agent } from 'agents';
import type { Env } from '../env';
import { pipelineDeps } from '../pipeline/env-deps';
import {
  BatchOrchestrator,
  type Launcher,
  type OrchestratorRecord,
  type OrchestratorStore,
} from '../pipeline/orchestrator';
import { buildBatchState, instanceId, type StageParams } from '../pipeline/stages';

const ORCH_KEY = 'orchestrator';
/** Seconds a sample batch may be in processing before the watchdog looks, and again before it fails it. */
const SAMPLE_WATCH_SECONDS = 300;
const UPLOAD_WATCH_SECONDS = 900;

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

  private async orchestrator(): Promise<BatchOrchestrator> {
    const deps = await pipelineDeps(this.env, (e) => void this.broadcast(JSON.stringify(e)));
    const launcher: Launcher = {
      launch: async (id, params) => {
        if (this.getWorkflow(id)) return;
        try {
          await this.runWorkflow('RECONCILE', params, { id });
        } catch (e) {
          // A double start finds the existing instance; any other error is real.
          if (!this.getWorkflow(id)) throw e;
        }
      },
      status: (id) => {
        const st = this.getWorkflow(id)?.status;
        return st === 'complete'
          ? 'complete'
          : st === 'errored'
            ? 'errored'
            : st
              ? 'running'
              : 'unknown';
      },
    };
    const store: OrchestratorStore = {
      load: async () => (await this.ctx.storage.get<OrchestratorRecord>(ORCH_KEY)) ?? null,
      save: async (r) => {
        await this.ctx.storage.put(ORCH_KEY, r);
      },
    };
    return new BatchOrchestrator(deps, launcher, store);
  }

  private async refresh(status: BatchState['status']): Promise<void> {
    const deps = await pipelineDeps(this.env, () => {});
    this.setState(await buildBatchState(deps, this.state.batchId, status));
  }

  /** Starts the batch's ingest instances. A second call finds the stored record and does nothing. */
  async start(batchId: string): Promise<{ workflowId: string }> {
    this.setState({ ...this.state, batchId, status: 'processing' });
    await (await this.orchestrator()).start(batchId);
    await this.refresh('processing');
    await this.schedule(await this.watchSeconds(batchId), 'watchdog', { batchId, attempt: 1 });
    return { workflowId: batchId };
  }

  /** How long a batch may stay in processing before the watchdog looks (decision 0046). */
  private async watchSeconds(batchId: string): Promise<number> {
    const row = await this.env.DB.prepare('SELECT source FROM batches WHERE id = ?1')
      .bind(batchId)
      .first<{ source: string }>();
    return row?.source === 'sample' ? SAMPLE_WATCH_SECONDS : UPLOAD_WATCH_SECONDS;
  }

  /**
   * A batch still processing after the first wait gets one resume; if it is still not done after
   * the second wait it is failed with a reason, so it never stays in processing for good.
   */
  async watchdog(p: { batchId: string; attempt: number }): Promise<void> {
    const orch = await this.orchestrator();
    if (await orch.resume()) {
      await this.refresh('done');
      return;
    }
    const row = await this.env.DB.prepare('SELECT status FROM batches WHERE id = ?1')
      .bind(p.batchId)
      .first<{ status: string | null }>();
    if (row?.status === 'done' || row?.status === 'failed') return;
    if (p.attempt === 1) {
      await this.schedule(await this.watchSeconds(p.batchId), 'watchdog', {
        batchId: p.batchId,
        attempt: 2,
      });
      return;
    }
    const outcome = await orch.abandon(
      'The batch did not finish in time; a resume did not help. Upload the files again.',
    );
    await this.refresh(outcome === 'done' ? 'done' : 'failed');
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
    if (this.state.batchId) await this.refresh(this.state.status);
  }

  /** A step event from an instance: set the document's entry (never increment) and pass it on. */
  override async onWorkflowProgress(_name: string, _id: string, progress: unknown): Promise<void> {
    const parsed = ConcordEvent.safeParse(progress);
    if (!parsed.success) return;
    const e = parsed.data;
    if (e.type === 'step') {
      const prev = this.state.docs[e.docId];
      this.setState({
        ...this.state,
        docs: {
          ...this.state.docs,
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
      });
    }
    this.broadcast(JSON.stringify(e));
  }

  // An instance's report is queued, not handled in the callback: replayed instances end within a
  // second, and handling each report in the request that delivered it nested the next stage's
  // launches inside it until the runtime refused ("Subrequest depth limit exceeded"). The queue runs
  // each report from its own invocation, one at a time, and retries a failed one.
  override async onWorkflowComplete(_name: string, id: string): Promise<void> {
    await this.queueReport(id, null);
  }

  override async onWorkflowError(_name: string, id: string, error: string): Promise<void> {
    console.log(`batch ${this.state.batchId}: instance ${id} errored: ${error.slice(0, 200)}`);
    await this.queueReport(id, error);
  }

  private async queueReport(id: string, error: string | null): Promise<void> {
    await this.queue<{ id: string; error: string | null }>(
      'processReport',
      { id, error },
      { id: `report:${id}`, retry: { maxAttempts: 6, baseDelayMs: 500, maxDelayMs: 10_000 } },
    );
  }

  /** Runs from the queue. */
  async processReport(p: { id: string; error: string | null }): Promise<void> {
    const orch = await this.orchestrator();
    await orch.onInstanceDone(p.id, p.error);
    const rec = await this.ctx.storage.get<OrchestratorRecord>(ORCH_KEY);
    await this.refresh(rec?.stage === 'done' ? 'done' : 'processing');
  }
}
