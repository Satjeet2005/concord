/**
 * Contract types come from @concord/contracts. The few the PRD defines in text but the package does
 * not export yet (the invoice-detail exception shape) are mirrored here word for word; swap each for
 * an import when it lands. Nothing here is invented: facts keys come from packages/core's rules.
 */
import type { InvoiceStatus, Role } from '@concord/contracts';

export type {
  Batch,
  BatchCounts,
  BatchState,
  CitedValue,
  ConcordEvent,
  DocKind,
  HeaderField,
  InvoiceListItem,
  InvoiceStatus,
  LineField,
  Role,
  StepName,
} from '@concord/contracts';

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

/** PRD, "Exception agent": the five actions an explanation may suggest. */
export type SuggestedAction = 'approve' | 'hold' | 'reject' | 'request_credit_note' | 'fix_field';

/** PRD, "Exception agent": what an explanation may cite. */
export type Citation =
  | { kind: 'field'; field: string; lineNo?: number }
  | { kind: 'clause'; clauseId: string }
  | { kind: 'po_line'; poNumber: string; lineNo: number }
  | { kind: 'grn'; grnNumber: string }
  | { kind: 'invoice'; invoiceId: string };

/** PRD, "API contract for the UI": one entry of `InvoiceDetail.exceptions`. */
export type ExceptionDetail = {
  id: string;
  code: ExceptionCode;
  severity: 'block' | 'review';
  subject: string;
  amountAtRiskPaise: number;
  facts: Record<string, number | string>;
  explanation: string;
  suggestedAction: SuggestedAction;
  citations: Citation[];
  status: 'open' | 'resolved' | 'waived';
  verified: boolean;
};

/**
 * PRD, "API contract for the UI": `GET /v1/invoices/:id`. NOT exported by @concord/contracts yet, so only
 * the parts U-08 reads are mirrored. The line, header and vendor shapes are what the dev fixtures carry
 * and must be confirmed against the real payload at T-24.
 */
export type InvoiceDetailView = {
  id: string;
  poNumber: string | null;
  vendor: { name: string; gstin: string } | null;
  header: {
    supplierGstin: string;
    buyerGstin: string;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalPaise: number;
  };
  lines: {
    lineNo: number;
    sku: string;
    description: string;
    hsn: string;
    uom: string;
    qtyMilli: number;
    unitPricePaise: number;
    taxablePaise: number;
    gstRateBp: number;
    taxPaise: number;
  }[];
  exceptions: ExceptionDetail[];
};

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
