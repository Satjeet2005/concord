/**
 * Contract types come from @concord/contracts. The few the PRD defines in text but the package does
 * not export yet (the invoice-detail exception shape) are mirrored here word for word; swap each for
 * an import when it lands. Nothing here is invented: facts keys come from packages/core's rules.
 */
import type { InvoiceDetail, Role } from '@concord/contracts';

export type {
  Batch,
  BatchCounts,
  BatchState,
  CitedValue,
  ConcordEvent,
  CreateGrnBody,
  DecisionAction,
  DecisionBody,
  DocKind,
  ExceptionCode,
  FieldFixBody,
  HeaderField,
  HoldReason,
  InvoiceDetail,
  InvoiceListItem,
  InvoiceStatus,
  LineField,
  ReprocessBody,
  Role,
  StepName,
} from '@concord/contracts';
export { EXCEPTION_CODES } from '@concord/contracts';

/** One exception of `InvoiceDetail.exceptions`, as the API sends it. */
export type ExceptionDetail = InvoiceDetail['exceptions'][number];
/** What an explanation cites: a flat object with a `kind` and the fields that kind uses. */
export type Citation = ExceptionDetail['citations'][number];
export type SuggestedAction = ExceptionDetail['suggestedAction'];
export type MatchStatus = 'matched' | 'variance' | 'unmatched';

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
