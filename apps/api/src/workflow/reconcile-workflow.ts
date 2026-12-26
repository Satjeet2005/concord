import type { ConcordEvent } from '@concord/contracts';
import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from 'agents/workflows';
import type { BatchAgent } from '../agent/batch-agent';
import type { Env } from '../env';
import { pipelineDeps } from '../pipeline/env-deps';
import { reconcileBatch } from '../pipeline/runner';
import type { StepRunner } from '../pipeline/types';

type Params = { batchId: string; mode: 'full' | 'reprocess'; invoiceIds?: string[] };

/**
 * The per-batch Workflow. All logic lives in `pipeline/runner.ts`; this class only maps the
 * pipeline's step runner onto `step.do` and its progress events onto `reportProgress`.
 * LLM steps retry 3 times with exponential backoff and a 2-minute timeout; pure steps retry once.
 */
export class ReconcileWorkflow extends AgentWorkflow<BatchAgent, Params, ConcordEvent, Env> {
  override async run(event: AgentWorkflowEvent<Params>, step: AgentWorkflowStep): Promise<void> {
    const { batchId } = event.payload;
    const deps = await pipelineDeps(this.env, (e) => this.reportProgress(e));
    const runner: StepRunner = {
      do: (name, opts, fn) =>
        step.do(
          name,
          opts.kind === 'llm'
            ? {
                retries: { limit: 3, delay: '5 seconds', backoff: 'exponential' },
                timeout: '2 minutes',
              }
            : {
                retries: { limit: 1, delay: '2 seconds', backoff: 'constant' },
                timeout: '1 minute',
              },
          // A step result must be JSON (and under 1 MiB): the pipeline returns keys and counts.
          fn as () => Promise<never>,
        ) as Promise<never>,
    };
    const state = await reconcileBatch(deps, runner, batchId);
    await step.reportComplete(state);
  }
}
