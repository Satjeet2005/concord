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

export const Batch = z.object({
  id: z.string(),
  name: z.string().nullable(),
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
