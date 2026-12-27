import { z } from 'zod';
import { DecisionAction, ExceptionCode, InvoiceStatus } from './invoices';

/** Response bodies that have no other home in the contracts (frozen with them at 1.0.0). */

/** RFC 9457 `application/problem+json`, with the API's stable `code`. */
export const PROBLEM_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHORIZED',
  'FORBIDDEN_ROLE',
  'NOT_FOUND',
  'INVALID_STATE',
  'PAYLOAD_TOO_LARGE',
  'RATE_LIMITED',
  'INTERNAL',
] as const;
export const Problem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.enum(PROBLEM_CODES),
  detail: z.string().optional(),
});
export type Problem = z.infer<typeof Problem>;

export const HealthResponse = z.object({ status: z.literal('ok') });
export const DecisionResponse = z.object({
  status: z
    .enum(['approved', 'on_hold', 'rejected', 'ready', 'exception'])
    .describe('the invoice status after the decision; a release returns it to ready or exception'),
});
export const ReprocessResponse = z.object({ workflowId: z.string(), promptVersion: z.string() });
export const CreateGrnResponse = z.object({
  grnId: z.string(),
  rematched: z.number().int().nonnegative(),
  /** Invoices whose status changed because of the receipt. */
  changed: z.array(z.string()),
});
export const EvalRunCreated = z.object({ id: z.string(), gatesPassed: z.boolean() });

/** `POST /v1/policy/reindex` (CI token). At most 5 documents per request. */
export const ReindexBody = z.object({
  docs: z
    .array(
      z.object({
        docType: z.enum(['policy', 'contract']),
        vendorId: z.string().optional(),
        markdown: z.string(),
      }),
    )
    .min(1)
    .max(5),
});
export const ReindexResponse = z.object({ chunks: z.number().int().nonnegative() });

/** Every status and code a client may meet, for generated clients. */
export const ENUMS = { InvoiceStatus, DecisionAction, ExceptionCode };
