import { consume } from '../limits';

/** The batch has used its provider-request budget. Nothing was sent. */
export class BatchBudgetError extends Error {
  readonly code = 'BATCH_BUDGET';
  constructor(readonly cap: number) {
    super(`BATCH_BUDGET: the batch has used its ${cap} provider requests`);
    this.name = 'BatchBudgetError';
  }
}

/** The AI SDK may wrap an error thrown inside `fetch`, so look through the cause chain. */
export function asBudgetError(e: unknown): BatchBudgetError | null {
  for (let x: unknown = e, i = 0; x && i < 5; i++) {
    if (x instanceof BatchBudgetError) return x;
    if (x instanceof Error && x.message.startsWith('BATCH_BUDGET')) {
      return new BatchBudgetError(Number(/\d+/.exec(x.message)?.[0] ?? 0));
    }
    x = x instanceof Error ? x.cause : undefined;
  }
  return null;
}

/** Taken before each provider request and given back when the gateway answers from its cache. */
export interface RequestGate {
  reserve(): Promise<void>;
  refund(): Promise<void>;
}

/**
 * A per-batch counter in `request_counters` (scope `batch:gemini`, bucket = batch id). `reserve` is
 * one atomic upsert that refuses past the cap, so parallel Workflow instances can never overshoot.
 */
export function d1RequestGate(
  d1: D1Database,
  batchId: string,
  cap: number,
  now: () => number = Date.now,
): RequestGate {
  return {
    async reserve() {
      if (!(await consume(d1, 'batch:gemini', batchId, cap, now())))
        throw new BatchBudgetError(cap);
    },
    async refund() {
      await d1
        .prepare(
          "UPDATE request_counters SET count = max(count - 1, 0) WHERE scope = 'batch:gemini' AND bucket = ?1",
        )
        .bind(batchId)
        .run();
    },
  };
}
