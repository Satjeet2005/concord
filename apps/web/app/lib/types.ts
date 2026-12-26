/**
 * Contract types come from @concord/contracts. The few the PRD defines in text but the package does
 * not export yet (the invoice-detail exception shape) are mirrored here word for word; swap each for
 * an import when it lands. Nothing here is invented: facts keys come from packages/core's rules.
 */
import type { CitedValue, HeaderField, InvoiceStatus, LineField, Role } from '@concord/contracts';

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

/** PRD, "API contract for the UI": `MatchStatus` and `ScoreParts` are not exported by contracts yet. */
export type ScoreParts = { code: number; desc: number; price: number; qty: number };
export type MatchStatus = 'matched' | 'unmatched';

/**
 * PRD, "API contract for the UI": `GET /v1/invoices/:id`, word for word. NOT exported by
 * @concord/contracts yet: swap for the import when it lands (T-24).
 */
export type InvoiceDetail = {
  id: string;
  batchId: string;
  docId: string;
  status: InvoiceStatus;
  requiredRole: Role | null;
  amountAtRiskPaise: number;
  vendor: { id: string; name: string; gstin: string } | null;
  po: { id: string; poNumber: string } | null;
  pages: { n: number; width: number; height: number }[];
  header: Record<HeaderField, CitedValue>;
  lines: {
    lineNo: number;
    fields: Record<LineField, CitedValue>;
    match: {
      poLineNo: number;
      score: number;
      scoreParts: ScoreParts;
      status: MatchStatus;
      billedToDateMilli: number;
      acceptedToDateMilli: number;
    } | null;
  }[];
  exceptions: ExceptionDetail[];
  decisions: {
    actorName: string;
    action: DecisionAction;
    reason: string | null;
    createdAt: number;
  }[];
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
