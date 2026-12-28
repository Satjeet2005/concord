import type { PillTone } from '../components/ui/StatusPill';
import type { InvoiceStatus } from './types';

/** Plain-English names for the fifteen exception codes (PRD, exception catalogue). */
export const CODE_LABEL: Record<string, string> = {
  FIELD_UNVERIFIED: 'Field unverified',
  GSTIN_INVALID: 'GSTIN invalid',
  VENDOR_MISMATCH: 'Vendor mismatch',
  NO_PO: 'No purchase order',
  TAX_TYPE_MISMATCH: 'Wrong tax type',
  GST_RATE_INVALID: 'GST rate invalid',
  TAX_MATH_ERROR: 'Tax maths error',
  UNMATCHED_LINE: 'Unmatched line',
  PRICE_VARIANCE: 'Price variance',
  QTY_OVER_RECEIVED: 'Billed over received',
  QTY_OVER_ORDERED: 'Billed over ordered',
  NO_RECEIPT: 'No receipt yet',
  DUPLICATE_INVOICE: 'Possible duplicate',
  BANK_CHANGED: 'Bank account changed',
  AGENT_UNVERIFIED: 'Explanation unverified',
};

export const codeLabel = (code: string) => CODE_LABEL[code] ?? code;

/** DESIGN.md: GSTIN and bank-account failures use the red "blocked" style; the rest are amber. */
export const codeTone = (code: string): PillTone =>
  code === 'GSTIN_INVALID' || code === 'BANK_CHANGED' ? 'blocked' : 'variance';

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  received: 'Received',
  extracted: 'Extracted',
  validated: 'Validated',
  matched: 'Matched',
  ready: 'Ready, one click',
  exception: 'Needs a decision',
  on_hold: 'On hold',
  approved: 'Approved',
  rejected: 'Rejected',
  failed: 'Failed',
};

/** Statuses a person acts on, in queue order. */
export const OPEN_STATUSES: InvoiceStatus[] = ['exception', 'failed', 'on_hold', 'ready'];
export const IN_FLIGHT: InvoiceStatus[] = ['received', 'extracted', 'validated', 'matched'];
