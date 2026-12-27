import { z } from 'zod';
import { ExceptionCode } from './invoices';

/**
 * `GET /v1/metrics/summary` (PRD US-12): exactly the impact metrics of the PRD table, over a
 * window: one batch, a date range (Pacific dates), or everything.
 */
export const MetricsQuery = z.object({
  batchId: z.string().min(1).optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type MetricsQuery = z.infer<typeof MetricsQuery>;

export const MetricsSummary = z.object({
  window: z.object({
    batchId: z.string().nullable(),
    from: z.string().nullable(),
    to: z.string().nullable(),
    /** Invoices in the window: the denominator of the touchless rate and of cost per invoice. */
    invoices: z.number().int().nonnegative(),
  }),
  /** Invoices routed `ready` or auto-approved with zero corrections and no exception, ÷ invoices. */
  touchless: z.object({ count: z.number().int(), rate: z.number().nullable() }),
  exceptionsByCode: z.array(z.object({ code: ExceptionCode, count: z.number().int() })),
  /** Sum of the amount at risk on rejected invoices and invoices with a credit-note request. */
  amountAtRiskCaughtPaise: z.number().int(),
  cost: z.object({
    llmCalls: z.number().int(),
    inputTokens: z.number().int(),
    outputTokens: z.number().int(),
    /** Billed micro-USD: 0 on free tiers. */
    billedMicroUsd: z.number().int(),
    /** What the same tokens cost at the dated reference prices (decision 0011). */
    paidEquivMicroUsd: z.number().int(),
    billedPerInvoiceUsd: z.number().nullable(),
    paidEquivPerInvoiceUsd: z.number().nullable(),
  }),
  /** Final-status time minus batch start, over invoices no person has touched (see `samples`). */
  latencyMs: z.object({
    p50: z.number().int().nullable(),
    p95: z.number().int().nullable(),
    samples: z.number().int().nonnegative(),
  }),
});
export type MetricsSummary = z.infer<typeof MetricsSummary>;
