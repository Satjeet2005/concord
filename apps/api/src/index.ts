import { DurableObject, WorkflowEntrypoint } from 'cloudflare:workers';
import { app } from './app';

// Placeholder classes so the bindings in wrangler.jsonc resolve.
// T-18 replaces them with the real ReconcileWorkflow (AgentWorkflow) and BatchAgent (Agent).
export class ReconcileWorkflow extends WorkflowEntrypoint {
  override async run(): Promise<void> {
    throw new Error('ReconcileWorkflow is a placeholder until T-18');
  }
}

export class BatchAgent extends DurableObject {}

export default app;
