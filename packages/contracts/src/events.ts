import { z } from 'zod';
import { InvoiceStatus } from './invoices';

/** Event schema v1 (PRD "Orchestration"): what the BatchAgent sends to a connected client. */

export const DocKind = z.enum(['po', 'grn', 'invoice', 'unknown']);
export type DocKind = z.infer<typeof DocKind>;

/** The pipeline steps a document passes through, in order. `ground` runs inside `extract`. */
export const StepName = z.enum([
  'classify',
  'parse',
  'extract',
  'ground',
  'validate',
  'match',
  'route',
  'explain',
  'finalize',
]);
export type StepName = z.infer<typeof StepName>;

export const StepStatus = z.enum(['running', 'done', 'failed']);

export const BatchCounts = z.object({
  docs: z.number().int().nonnegative(),
  invoices: z.number().int().nonnegative(),
  ready: z.number().int().nonnegative(),
  exception: z.number().int().nonnegative(),
  on_hold: z.number().int().nonnegative(),
  approved: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});
export type BatchCounts = z.infer<typeof BatchCounts>;

export const ConcordEvent = z.discriminatedUnion('type', [
  z.object({
    v: z.literal(1),
    type: z.literal('step'),
    docId: z.string(),
    invoiceId: z.string().optional(),
    step: StepName,
    status: StepStatus,
    ms: z.number().int().nonnegative().optional(),
    summary: z.string().optional(),
  }),
  z.object({
    v: z.literal(1),
    type: z.literal('invoice.status'),
    invoiceId: z.string(),
    status: InvoiceStatus,
    amountAtRiskPaise: z.number().int().nonnegative(),
    exceptionCodes: z.array(z.string()),
  }),
  z.object({
    v: z.literal(1),
    type: z.literal('agent.delta'),
    invoiceId: z.string(),
    text: z.string(),
  }),
  z.object({
    v: z.literal(1),
    type: z.literal('agent.tool'),
    invoiceId: z.string(),
    tool: z.string(),
    input: z.unknown(),
  }),
  z.object({ v: z.literal(1), type: z.literal('batch.done'), counts: BatchCounts }),
]);
export type ConcordEvent = z.infer<typeof ConcordEvent>;

export const DocState = z.object({
  kind: DocKind.nullable(),
  invoiceId: z.string().optional(),
  step: StepName,
  status: z.enum(['pending', 'running', 'done', 'failed']),
  error: z.string().optional(),
});
export type DocState = z.infer<typeof DocState>;

/** The Agent's synced state. Small on purpose: spans and fields stay in D1. */
export const BatchState = z.object({
  batchId: z.string(),
  status: z.enum(['idle', 'processing', 'done', 'failed']),
  docs: z.record(z.string(), DocState),
  counts: BatchCounts,
});
export type BatchState = z.infer<typeof BatchState>;

export const emptyCounts = (): BatchCounts => ({
  docs: 0,
  invoices: 0,
  ready: 0,
  exception: 0,
  on_hold: 0,
  approved: 0,
  failed: 0,
});

/** Counts are recomputed from the docs and invoice statuses, never incremented (a repeat is harmless). */
export function recount(
  docs: BatchState['docs'],
  invoiceStatus: Readonly<Record<string, string>>,
): BatchCounts {
  const c = emptyCounts();
  c.docs = Object.keys(docs).length;
  for (const d of Object.values(docs)) if (d.invoiceId) c.invoices++;
  for (const s of Object.values(invoiceStatus)) {
    if (s === 'ready' || s === 'exception' || s === 'on_hold' || s === 'approved' || s === 'failed')
      c[s]++;
  }
  return c;
}
