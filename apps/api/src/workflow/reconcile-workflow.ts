import type { ConcordEvent } from '@concord/contracts';
import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from 'agents/workflows';
import type { BatchAgent } from '../agent/batch-agent';
import type { Env } from '../env';
import { pipelineDeps } from '../pipeline/env-deps';
import { BUDGET, SubrequestMeter } from '../pipeline/meter';
import {
  explainStage,
  ingestDoc,
  matchStage,
  reprocessStage,
  type StageParams,
} from '../pipeline/stages';
import type { StepRunner } from '../pipeline/types';

/**
 * One Workflow instance of one stage (decision 0035): `ingest` a document, `match` a PO group, or
 * `explain` an exception invoice. The BatchAgent starts the instances and orders the stages. All
 * logic lives in `pipeline/stages.ts`; this class maps the step runner onto `step.do`, the progress
 * events onto `reportProgress`, and logs each step's subrequest counts (`subreq` lines in the
 * Worker logs) against the Free-plan budget. LLM steps retry 3 times with exponential backoff and a
 * 2-minute timeout; pure steps retry once.
 */
export class ReconcileWorkflow extends AgentWorkflow<BatchAgent, StageParams, ConcordEvent, Env> {
  override async run(
    event: AgentWorkflowEvent<StageParams>,
    step: AgentWorkflowStep,
  ): Promise<void> {
    const p = event.payload;
    const meter = new SubrequestMeter();
    const label = p.stage === 'ingest' ? p.docId : p.stage === 'match' ? p.key : p.invoiceId;
    const log = (name: string, d: { external: number; service: number }, total = false) => {
      const over = total
        ? d.external > BUDGET.instanceExternal || d.service > BUDGET.instanceService
        : d.external + d.service > BUDGET.stepTotal;
      console.log(
        JSON.stringify({ ev: 'subreq', stage: p.stage, id: label, step: name, total, ...d, over }),
      );
    };
    const deps = await pipelineDeps(
      this.env,
      (e) => {
        meter.service++;
        return this.reportProgress(e);
      },
      Date.now,
      meter,
      p.batchId,
    );
    const runner: StepRunner = {
      do: (name, opts, fn) =>
        step.do(
          name,
          opts.kind === 'llm'
            ? {
                // A step may wait for a request slot (the shared per-minute budget) and, after a 429,
                // be tried again minutes later: after 15, 30, 60, 120 and 240 seconds (about 8 minutes in all).
                retries: { limit: 5, delay: '15 seconds', backoff: 'exponential' },
                timeout: '10 minutes',
              }
            : {
                retries: { limit: 1, delay: '2 seconds', backoff: 'constant' },
                timeout: '1 minute',
              },
          // A step result must be JSON (and under 1 MiB): the pipeline returns keys and counts.
          (async () => {
            meter.lap();
            try {
              return await fn();
            } finally {
              log(name, meter.lap());
            }
          }) as () => Promise<never>,
        ) as Promise<never>,
    };
    if (p.stage === 'ingest') await ingestDoc(deps, runner, p.docId);
    else if (p.stage === 'match') await matchStage(deps, runner, p.key);
    else if (p.stage === 'reprocess') await reprocessStage(deps, runner, p);
    else await explainStage(deps, runner, p);
    log('instance', { external: meter.external, service: meter.service }, true);
    await step.reportComplete({ stage: p.stage });
  }
}
