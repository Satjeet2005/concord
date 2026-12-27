import type { BatchState } from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { eq } from 'drizzle-orm';
import { documents } from '../db/schema';
import {
  explainStage,
  finalizeBatch,
  ingestDoc,
  matchStage,
  planExplainStage,
  planMatchStage,
} from './stages';
import { sweepHolds } from './steps';
import type { PipelineDeps, StepRunner } from './types';

/** Documents processed at once by the inline runner. The model's RPM throttle paces the calls. */
export const DOC_CONCURRENCY = 5;
/** Agent calls at once by the inline runner. */
export const EXPLAIN_CONCURRENCY = 3;

async function pool<T>(items: readonly T[], size: number, fn: (x: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++] as T;
        await fn(item);
      }
    }),
  );
}

/**
 * A whole batch in one process, through the same stage functions the fan-out uses (decision 0035).
 * Production does not call this: the BatchAgent starts one Workflow instance per document, PO group
 * and exception invoice, because one instance cannot hold a batch's subrequests on the Free plan.
 * Tests and local tools use it with a fake step runner. Step names are deterministic, so a replay
 * resumes in place.
 */
export async function reconcileBatch(
  deps: PipelineDeps,
  step: StepRunner,
  batchId: string,
): Promise<BatchState> {
  const docIds = await step.do('load-batch', { kind: 'pure' }, async () => {
    const rows = await deps.db.select().from(documents).where(eq(documents.batchId, batchId));
    return rows.map((r) => r.id).sort();
  });
  await step.do('sweep-holds', { kind: 'pure' }, () =>
    sweepHolds(deps, pacificDate(deps.now()), { batchId }),
  );
  await pool(docIds, DOC_CONCURRENCY, (docId) => ingestDoc(deps, step, docId));

  const groups = await step.do('plan-match', { kind: 'pure' }, () => planMatchStage(deps, batchId));
  await pool(groups, DOC_CONCURRENCY, (key) => matchStage(deps, step, key));

  const toExplain = await step.do('plan-explain', { kind: 'pure' }, () =>
    planExplainStage(deps, batchId),
  );
  await pool(toExplain, EXPLAIN_CONCURRENCY, (item) => explainStage(deps, step, item));

  return step.do('finalize', { kind: 'pure' }, () => finalizeBatch(deps, batchId));
}
