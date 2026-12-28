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
    return { workflowId: batchId };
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

  override async onWorkflowComplete(_name: string, id: string): Promise<void> {
    await this.finished(id, null);
  }

  override async onWorkflowError(_name: string, id: string, error: string): Promise<void> {
    console.log(`batch ${this.state.batchId}: instance ${id} errored: ${error.slice(0, 200)}`);
    await this.finished(id, error);
  }

  /** Callbacks run one at a time: a burst of replayed instances ends within a second. */
  private callbacks: Promise<unknown> = Promise.resolve();

  private finished(id: string, error: string | null): Promise<void> {
    const run = this.callbacks.then(() => this.finishedOnce(id, error));
    this.callbacks = run.catch(() => undefined);
    return run;
  }

  private async finishedOnce(id: string, error: string | null): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        const orch = await this.orchestrator();
        await orch.onInstanceDone(id, error);
        const rec = await this.ctx.storage.get<OrchestratorRecord>(ORCH_KEY);
        await this.refresh(rec?.stage === 'done' ? 'done' : 'processing');
        return;
      } catch (e) {
        // The Workflow's own error text drops the cause of a failed query; keep it.
        const cause = e instanceof Error && e.cause instanceof Error ? e.cause : e;
        console.log(
          JSON.stringify({
            ev: 'agent_callback_failed',
            id,
            attempt,
            name: cause instanceof Error ? cause.name : typeof cause,
            message: String(cause instanceof Error ? cause.message : cause).slice(0, 500),
          }),
        );
        if (attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }
}
