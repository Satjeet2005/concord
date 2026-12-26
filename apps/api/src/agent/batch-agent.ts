import { type BatchState, ConcordEvent, emptyCounts, recount } from '@concord/contracts';
import { Agent } from 'agents';
import type { Env } from '../env';

/**
 * One BatchAgent per batch: it owns the live state and the WebSocket clients, starts the
 * ReconcileWorkflow, and turns each step's progress into state and events. State holds only
 * counts and per-document steps, never spans or fields (they sync to every client on each change).
 */
export class BatchAgent extends Agent<Env, BatchState> {
  override initialState: BatchState = {
    batchId: '',
    status: 'idle',
    docs: {},
    counts: emptyCounts(),
  };

  /** Starts the batch's Workflow. A second call finds the first instance and does nothing. */
  async start(batchId: string): Promise<{ workflowId: string }> {
    if (this.getWorkflow(batchId)) return { workflowId: batchId };
    this.setState({ ...this.state, batchId, status: 'processing' });
    try {
      await this.runWorkflow('RECONCILE', { batchId, mode: 'full' }, { id: batchId });
    } catch (e) {
      if (!this.getWorkflow(batchId)) throw e;
    }
    return { workflowId: batchId };
  }

  /**
   * A progress report from the Workflow. It sets the document's entry (never increments, because a
   * replayed step reports again), recomputes the counts, then `setState` persists and broadcasts.
   */
  override async onWorkflowProgress(_name: string, _id: string, progress: unknown): Promise<void> {
    const parsed = ConcordEvent.safeParse(progress);
    if (!parsed.success) return;
    const e = parsed.data;
    const docs = { ...this.state.docs };
    const statuses: Record<string, string> = {};
    if (e.type === 'step') {
      const prev = docs[e.docId];
      docs[e.docId] = {
        kind: prev?.kind ?? null,
        ...((e.invoiceId ?? prev?.invoiceId) ? { invoiceId: e.invoiceId ?? prev?.invoiceId } : {}),
        step: e.step,
        status: e.status === 'running' ? 'running' : e.status === 'failed' ? 'failed' : 'done',
        ...(e.status === 'failed' && e.summary ? { error: e.summary } : {}),
      } as BatchState['docs'][string];
    }
    if (e.type === 'invoice.status') statuses[e.invoiceId] = e.status;
    const status = e.type === 'batch.done' ? 'done' : this.state.status;
    const counts = e.type === 'batch.done' ? e.counts : recount(docs, { ...statuses });
    this.setState({ ...this.state, docs, counts, status });
    this.broadcast(JSON.stringify(e));
  }

  override async onWorkflowError(_name: string, _id: string, error: string): Promise<void> {
    console.log(`batch ${this.state.batchId}: workflow error: ${error.slice(0, 200)}`);
    this.setState({ ...this.state, status: 'failed' });
  }
}
