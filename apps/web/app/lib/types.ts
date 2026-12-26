/**
 * Types the PRD's API contract defines that packages/contracts does not export yet (they land with
 * T-22 to T-24). They mirror the PRD text exactly. When the contract freezes, replace each with an
 * import from @concord/contracts; nothing else in the web app should need to change.
 */
import type { InvoiceStatus, Role } from '@concord/contracts';

export type { Batch, InvoiceListItem, InvoiceStatus, Role } from '@concord/contracts';

export const EXCEPTION_CODES = [
  'FIELD_UNVERIFIED',
  'GSTIN_INVALID',
  'VENDOR_MISMATCH',
  'NO_PO',
  'TAX_TYPE_MISMATCH',
  'GST_RATE_INVALID',
  'TAX_MATH_ERROR',
  'UNMATCHED_LINE',
  'PRICE_VARIANCE',
  'QTY_OVER_RECEIVED',
  'QTY_OVER_ORDERED',
  'NO_RECEIPT',
  'DUPLICATE_INVOICE',
  'BANK_CHANGED',
  'AGENT_UNVERIFIED',
] as const;
export type ExceptionCode = (typeof EXCEPTION_CODES)[number];

/** Step names in `ConcordEvent` (PRD step plan). */
export type StepName =
  | 'classify'
  | 'parse'
  | 'extract'
  | 'ground'
  | 'validate'
  | 'match'
  | 'route'
  | 'explain'
  | 'finalize';
export type DocKind = 'invoice' | 'po' | 'grn' | 'other';

export type BatchState = {
  batchId: string;
  status: 'idle' | 'processing' | 'done' | 'failed';
  docs: Record<
    string,
    {
      kind: DocKind | null;
      invoiceId?: string;
      step: StepName;
      status: 'pending' | 'running' | 'done' | 'failed';
      error?: string;
    }
  >;
  counts: {
    docs: number;
    invoices: number;
    ready: number;
    exception: number;
    on_hold: number;
    approved: number;
    failed: number;
  };
};

export type ConcordEvent =
  | {
      v: 1;
      type: 'step';
      docId: string;
      invoiceId?: string;
      step: StepName;
      status: 'running' | 'done' | 'failed';
      ms?: number;
      summary?: string;
    }
  | {
      v: 1;
      type: 'invoice.status';
      invoiceId: string;
      status: InvoiceStatus;
      amountAtRiskPaise: number;
      exceptionCodes: ExceptionCode[];
    }
  | { v: 1; type: 'agent.delta'; invoiceId: string; text: string }
  | { v: 1; type: 'agent.tool'; invoiceId: string; tool: string; input: unknown }
  | { v: 1; type: 'batch.done'; counts: BatchState['counts'] };

export type DecisionAction = 'approve' | 'hold' | 'reject' | 'request_credit_note';
export type DecisionBody = {
  action: DecisionAction;
  reason?: string;
  reviewMs: number;
  expectedStatus: InvoiceStatus;
};

/** RFC 9457 error codes the API promises (PRD, cross-cutting). */
export type ProblemCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'INVALID_STATE'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export type { Role as DemoRole };
