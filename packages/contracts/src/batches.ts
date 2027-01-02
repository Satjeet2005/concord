import { z } from 'zod';
import { InvoiceStatus } from './invoices';

/** `created` is a batch whose files are still going up; the table stores it as NULL. */
export const BatchStatus = z.enum(['created', 'processing', 'done', 'failed']);
export type BatchStatus = z.infer<typeof BatchStatus>;

export const CreateBatchBody = z.object({ name: z.string().trim().min(1).max(120).optional() });
export type CreateBatchBody = z.infer<typeof CreateBatchBody>;

export const CreateBatchResponse = z.object({ batchId: z.string() });
export const UploadResponse = z.object({ docId: z.string(), deduped: z.boolean() });
export const StartResponse = z.object({ batchId: z.string(), workflowId: z.string() });
export const SampleResponse = z.object({
  batchId: z.string(),
  /**
   * Bearer token bound to this sample batch, valid 24 h (decision 0048). It reads the batch and
   * decides on its invoices; send `X-Concord-Role: clerk | manager | cfo` to act as that role. For the
   * WebSocket, offer it as the `bearer.<token>` subprotocol.
   */
  visitorToken: z.string().min(1),
});

/**
 * The showcase (decision 0054): one permanent, pre-reconciled sample batch anyone can read with no
 * token, so the demo never dead-ends when the day's sample cap is used up. `GET /v1/showcase` names it;
 * `GET /v1/showcase/batches/{id}`, `/batches/{id}/invoices`, `/invoices/{id}` (with its exceptions),
 * `/documents/{id}/file` and `/metrics/summary` answer for it like the routes without `/showcase`, and
 * nothing else does: every write, and Ask, is refused.
 */
export const ShowcaseInfo = z.object({ batchId: z.string(), status: BatchStatus });
export type ShowcaseInfo = z.infer<typeof ShowcaseInfo>;

/**
 * The 429 body of `POST /v1/batches/sample` when the day's cap is used up. `resetsAt` is the next
 * 00:00 UTC, when the caps reset (`Retry-After` is the seconds until then); `showcaseBatchId` is the
 * batch to show instead, present once the showcase exists.
 */
export const SampleCapProblem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.literal(429),
  code: z.literal('RATE_LIMITED'),
  detail: z.string().optional(),
  scope: z.enum(['daily', 'internal-daily']),
  resetsAt: z.string().datetime(),
  showcaseBatchId: z.string().optional(),
});
export type SampleCapProblem = z.infer<typeof SampleCapProblem>;

export const Batch = z.object({
  id: z.string(),
  name: z.string().nullable(),
  /** The showcase batch (decision 0054) is a kept sample batch and reports `sample`; `GET /v1/showcase` says which batch it is. */
  source: z.enum(['upload', 'sample']),
  status: BatchStatus,
  workflowId: z.string().nullable(),
  createdAt: z.number().int(),
  completedAt: z.number().int().nullable(),
  counts: z.object({
    documents: z.number().int(),
    /** Invoices per status; a status with no invoice is 0. */
    invoices: z.record(InvoiceStatus, z.number().int()),
  }),
});
export type Batch = z.infer<typeof Batch>;
