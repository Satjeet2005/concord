/**
 * The daily write budget that the sample caps share (decisions 0047 and 0052). One sample batch writes
 * about 1,406 D1 rows (measured on staging); the free plan allows 100,000 a day; the rule is to stay at
 * or under 60% of that, so the public cap and the internal cap together may not exceed 42 batches.
 */
export const D1_ROWS_WRITTEN_PER_DAY = 100_000;
export const D1_ROWS_PER_SAMPLE_BATCH = 1_406;
export const WRITE_BUDGET_SHARE = 0.6;

/** The most sample batches a UTC day may start, public and internal together. */
export const MAX_SAMPLE_BATCHES_PER_DAY = Math.floor(
  (D1_ROWS_WRITTEN_PER_DAY * WRITE_BUDGET_SHARE) / D1_ROWS_PER_SAMPLE_BATCH,
);

/** Says why a pair of caps is over the shared budget, or null when it fits. */
export function overBudget(publicPerDay: number, internalPerDay: number): string | null {
  const total = publicPerDay + internalPerDay;
  return total <= MAX_SAMPLE_BATCHES_PER_DAY
    ? null
    : `batchesPerDay ${publicPerDay} + internalBatchesPerDay ${internalPerDay} = ${total}, over the ${MAX_SAMPLE_BATCHES_PER_DAY} a day that the 60% write budget allows`;
}
