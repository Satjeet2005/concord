import { z } from 'zod';
import { CitedValue } from './extraction';
import { Role } from './policy';

export const InvoiceStatus = z.enum([
  'received',
  'extracted',
  'validated',
  'matched',
  'ready',
  'exception',
  'on_hold',
  'approved',
  'rejected',
  'failed',
]);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

/** One row of `GET /v1/batches/:id/invoices`. Header fields are null until extraction has run. */
export const InvoiceListItem = z.object({
  id: z.string().min(1),
  docId: z.string().min(1),
  filename: z.string().min(1),
  invoiceNumber: z.string().nullable(),
  vendorName: z.string().nullable(),
  /** The seller's name as extracted from the invoice (the printed text), beside the master `vendorName`. */
  supplierName: z.string().nullable(),
  invoiceDate: z.string().nullable(),
  totalPaise: z.number().int().nullable(),
  status: InvoiceStatus,
  amountAtRiskPaise: z.number().int().nonnegative(),
  exceptionCodes: z.array(z.string()),
  requiredRole: Role.nullable(),
  /** Approved by the policy's auto-approve rule (decision actor `system:policy`), not by a person. */
  autoApproved: z.boolean(),
  updatedAt: z.number().int(),
});
export type InvoiceListItem = z.infer<typeof InvoiceListItem>;

// --- T-22: review, decisions, corrections ----------------------------------------------------------

/** Every code the rules and the agent can raise (PRD exception catalogue). */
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
export const ExceptionCode = z.enum(EXCEPTION_CODES);
export type ExceptionCode = z.infer<typeof ExceptionCode>;

export const DecisionAction = z.enum([
  'approve',
  'hold',
  'reject',
  'request_credit_note',
  'release',
]);
export type DecisionAction = z.infer<typeof DecisionAction>;
export const SuggestedAction = z.enum([
  'approve',
  'hold',
  'reject',
  'request_credit_note',
  'fix_field',
]);

/** `POST /v1/invoices/:id/decision`. A reason is required for everything but a plain approve. */
export const DecisionBody = z.object({
  action: DecisionAction,
  reason: z.string().max(500).optional(),
  reviewMs: z.number().int().nonnegative(),
  expectedStatus: InvoiceStatus,
});
export type DecisionBody = z.infer<typeof DecisionBody>;

/** `PATCH /v1/invoices/:id/fields/:name`. `lineNo` is 1-based and only for a line field. */
export const FieldFixBody = z.object({
  lineNo: z.number().int().positive().optional(),
  value: z.string().trim().min(1).max(200),
});
export type FieldFixBody = z.infer<typeof FieldFixBody>;

/** `POST /v1/invoices/:id/reprocess`. Omitted: the current extraction prompt. */
export const ReprocessBody = z.object({
  promptVersion: z
    .string()
    .regex(/^extract\.invoice@v\d+$/)
    .optional(),
});
export type ReprocessBody = z.infer<typeof ReprocessBody>;

/** `POST /v1/grns`. Lines name the PO line by number. */
export const CreateGrnBody = z.object({
  grnNumber: z.string().min(1).max(40),
  poNumber: z.string().min(1).max(40),
  receivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lines: z
    .array(
      z.object({
        poLineNo: z.number().int().positive(),
        qtyReceivedMilli: z.number().int().nonnegative(),
        qtyRejectedMilli: z.number().int().nonnegative(),
      }),
    )
    .min(1)
    .max(100),
});
export type CreateGrnBody = z.infer<typeof CreateGrnBody>;

export const MatchStatus = z.enum(['matched', 'variance', 'unmatched']);
export const ScoreParts = z.object({
  code: z.number(),
  desc: z.number(),
  price: z.number(),
  qty: z.number(),
});

export const InvoiceCitation = z.object({
  kind: z.enum(['field', 'clause', 'po_line', 'grn', 'invoice']),
  field: z.string().optional(),
  lineNo: z.number().int().optional(),
  clauseId: z.string().optional(),
  poNumber: z.string().optional(),
  grnNumber: z.string().optional(),
  invoiceId: z.string().optional(),
});

/**
 * Why an invoice is on hold: a receipt is awaited, a document of its vendor failed in the batch
 * (`AWAITING_DOCUMENT`, 1.2.0), a person held it, or a credit note was requested.
 */
export const HoldReason = z.enum([
  'AWAITING_RECEIPT',
  'AWAITING_DOCUMENT',
  'MANUAL',
  'CREDIT_NOTE_REQUESTED',
]);
export type HoldReason = z.infer<typeof HoldReason>;

/** `GET /v1/invoices/:id`: everything needed to review one invoice. */
export const InvoiceDetail = z.object({
  id: z.string(),
  batchId: z.string(),
  docId: z.string(),
  filename: z.string().nullable(),
  status: InvoiceStatus,
  requiredRole: Role.nullable(),
  amountAtRiskPaise: z.number().int(),
  totalPaise: z.number().int().nullable(),
  promptVersion: z.string().nullable(),
  /** Set while `status` is `on_hold`. */
  holdReason: HoldReason.nullable(),
  /** The Pacific date the receipt hold ends, while the hold is waiting for a receipt. */
  holdExpiresOn: z.string().nullable(),
  failure: z.object({ reason: z.string(), detail: z.string().nullable() }).nullable(),
  vendor: z.object({ id: z.string(), name: z.string(), gstin: z.string() }).nullable(),
  po: z.object({ id: z.string(), poNumber: z.string() }).nullable(),
  pages: z.array(z.object({ n: z.number().int(), width: z.number(), height: z.number() })),
  header: z.record(z.string(), CitedValue),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      fields: z.record(z.string(), CitedValue),
      match: z
        .object({
          poLineNo: z.number().int(),
          score: z.number(),
          scoreParts: ScoreParts,
          status: MatchStatus,
          billedToDateMilli: z.number().int(),
          acceptedToDateMilli: z.number().int(),
        })
        .nullable(),
    }),
  ),
  exceptions: z.array(
    z.object({
      id: z.string(),
      code: ExceptionCode,
      severity: z.enum(['block', 'review']),
      subject: z.string(),
      amountAtRiskPaise: z.number().int(),
      facts: z.record(z.string(), z.union([z.string(), z.number()])),
      explanation: z.string(),
      suggestedAction: SuggestedAction,
      citations: z.array(InvoiceCitation),
      status: z.enum(['open', 'resolved', 'waived']),
      /** False when the agent could not produce a verified explanation and the template stands in. */
      verified: z.boolean(),
    }),
  ),
  decisions: z.array(
    z.object({
      actorName: z.string(),
      action: DecisionAction,
      reason: z.string().nullable(),
      createdAt: z.number().int(),
    }),
  ),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetail>;

/** Query of `GET /v1/batches/:id/invoices`. */
export const InvoiceListQuery = z.object({
  status: InvoiceStatus.optional(),
  sort: z
    .enum([
      'amountAtRisk',
      '-amountAtRisk',
      'updatedAt',
      '-updatedAt',
      'total',
      '-total',
      'invoiceDate',
      '-invoiceDate',
    ])
    .default('-amountAtRisk'),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type InvoiceListQuery = z.infer<typeof InvoiceListQuery>;

export const InvoiceListPage = z.object({
  items: z.array(InvoiceListItem),
  nextCursor: z.string().nullable(),
});
export type InvoiceListPage = z.infer<typeof InvoiceListPage>;
