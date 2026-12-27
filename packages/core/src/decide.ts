/**
 * Decision rules (PRD "Decision rules"): which action may be taken on an invoice, by whom, and what
 * it does. Pure; the route loads the rows, calls this, and writes the result.
 */
import { allowedActions } from './agent';
import { ROLE_ORDER, type Role } from './route';

export type DecisionAction = 'approve' | 'hold' | 'reject' | 'request_credit_note';

export interface DecideInput {
  readonly action: DecisionAction;
  readonly reason: string | null;
  readonly expectedStatus: string;
  readonly invoice: {
    readonly status: string;
    readonly requiredRole: Role | null;
    readonly totalPaise: number;
  };
  readonly exceptions: ReadonlyArray<{
    readonly id: string;
    readonly code: string;
    readonly severity: 'block' | 'review';
    readonly status: 'open' | 'resolved' | 'waived';
  }>;
  /** `approvalLimitPaise` null means no limit (the CFO tier). */
  readonly actor: { readonly role: Role; readonly approvalLimitPaise: number | null };
}

export type DecideResult =
  | {
      readonly ok: true;
      readonly nextStatus: 'approved' | 'on_hold' | 'rejected';
      /** Open block exceptions a manager waived with this decision. */
      readonly waive: string[];
      readonly holdReason?: 'MANUAL' | 'CREDIT_NOTE_REQUESTED';
    }
  | {
      readonly ok: false;
      readonly code: 'INVALID_STATE' | 'FORBIDDEN_ROLE' | 'VALIDATION_FAILED';
      readonly message: string;
    };

const no = (code: 'INVALID_STATE' | 'FORBIDDEN_ROLE' | 'VALIDATION_FAILED', message: string) =>
  ({ ok: false, code, message }) as const;

const rank = (r: Role): number => ROLE_ORDER.indexOf(r);

export function decide(i: DecideInput): DecideResult {
  const { status } = i.invoice;
  if (i.expectedStatus !== status) {
    return no('INVALID_STATE', `The invoice is ${status}, not ${i.expectedStatus}.`);
  }
  const open = i.exceptions.filter((e) => e.status === 'open');
  const openBlocks = open.filter((e) => e.severity === 'block');
  const reason = i.reason?.trim() ? i.reason.trim() : null;

  // The transition first: a move the state does not allow is a 409 whoever asks.
  let allowed: boolean;
  switch (i.action) {
    case 'approve':
      allowed = status === 'ready' || status === 'exception';
      break;
    case 'reject':
      allowed = status === 'ready' || status === 'exception' || status === 'on_hold';
      break;
    case 'hold':
      allowed = status === 'ready' || status === 'exception';
      break;
    case 'request_credit_note':
      // Only where an open exception's suggested actions include it (price, quantity, tax codes).
      allowed =
        status === 'exception' &&
        open.some((e) => allowedActions(e.code, e.severity).includes('request_credit_note'));
      break;
  }
  if (!allowed) return no('INVALID_STATE', `${i.action} is not possible from ${status}.`);

  if (i.action !== 'approve' && reason === null) {
    return no('VALIDATION_FAILED', `A reason is required to ${i.action.replaceAll('_', ' ')}.`);
  }

  // Stopping a payment is never blocked: a hold is open to every role whatever the tier or amount.
  const need = i.invoice.requiredRole;
  if (i.action === 'hold')
    return { ok: true, nextStatus: 'on_hold', waive: [], holdReason: 'MANUAL' };
  if (need !== null && rank(i.actor.role) < rank(need)) {
    return no('FORBIDDEN_ROLE', `This invoice needs a ${need} or above.`);
  }
  if (i.actor.approvalLimitPaise !== null && i.invoice.totalPaise > i.actor.approvalLimitPaise) {
    return no('FORBIDDEN_ROLE', 'The invoice total is above your approval limit.');
  }

  if (i.action === 'approve') {
    if (openBlocks.length === 0) return { ok: true, nextStatus: 'approved', waive: [] };
    // Approving past a block exception is a waiver: manager or above, with a reason.
    if (rank(i.actor.role) < rank('manager')) {
      return no('FORBIDDEN_ROLE', 'Only a manager or above may waive a blocking exception.');
    }
    if (reason === null) return no('VALIDATION_FAILED', 'A reason is required to waive.');
    return { ok: true, nextStatus: 'approved', waive: openBlocks.map((e) => e.id) };
  }
  if (i.action === 'reject') return { ok: true, nextStatus: 'rejected', waive: [] };
  return { ok: true, nextStatus: 'on_hold', waive: [], holdReason: 'CREDIT_NOTE_REQUESTED' };
}
