/**
 * Decision rules (PRD "Decision rules"): which action may be taken on an invoice, by whom, and what
 * it does. Pure; the route loads the rows, calls this, and writes the result.
 */
import { allowedActions } from './agent';
import { ROLE_ORDER, type Role } from './route';

export type DecisionAction = 'approve' | 'hold' | 'reject' | 'request_credit_note' | 'release';

export type HoldReason =
  'AWAITING_RECEIPT' | 'AWAITING_DOCUMENT' | 'MANUAL' | 'CREDIT_NOTE_REQUESTED';

export interface DecideInput {
  readonly action: DecisionAction;
  readonly reason: string | null;
  readonly expectedStatus: string;
  readonly invoice: {
    readonly status: string;
    readonly requiredRole: Role | null;
    readonly totalPaise: number;
    /** Why an `on_hold` invoice is held; null otherwise. Only `release` reads it. */
    readonly holdReason?: HoldReason | null;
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
      /** `reroute` (release): the caller routes the invoice again on current data; see `releasedStatus`. */
      readonly nextStatus: 'approved' | 'on_hold' | 'rejected' | 'reroute';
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
    case 'release':
      // A person's hold (manual or credit note) is theirs to release, and so is a hold for a failed
      // document of the vendor (a manager's call). A receipt hold is the system's own and runs out.
      allowed =
        status === 'on_hold' &&
        (i.invoice.holdReason === 'MANUAL' ||
          i.invoice.holdReason === 'CREDIT_NOTE_REQUESTED' ||
          i.invoice.holdReason === 'AWAITING_DOCUMENT');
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
  if (i.action === 'release') {
    // Back to review, never to approved: no tier or limit applies, but a credit-note hold is a
    // manager's call, because a clerk could not have placed it past the invoice's own tier.
    if (i.invoice.holdReason === 'CREDIT_NOTE_REQUESTED' && rank(i.actor.role) < rank('manager')) {
      return no('FORBIDDEN_ROLE', 'Only a manager or above may release a credit-note hold.');
    }
    if (i.invoice.holdReason === 'AWAITING_DOCUMENT' && rank(i.actor.role) < rank('manager')) {
      return no(
        'FORBIDDEN_ROLE',
        'Only a manager or above may release an invoice waiting for a failed document.',
      );
    }
    return { ok: true, nextStatus: 'reroute', waive: [] };
  }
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

/**
 * Where a released invoice goes, from the route computed on current data. Never `approved` (a
 * released invoice is never touchless: an auto-approval becomes `ready` for its tier) and never
 * back to waiting for a receipt (the person overrode that: an `exception`). `tier` is the role the
 * total needs, used when the route carries none.
 */
export function releasedStatus<S extends string>(
  routed: { readonly status: S; readonly requiredRole: Role | null },
  tier: Role,
): {
  status: Exclude<S, 'approved' | 'on_hold'> | 'ready' | 'exception';
  requiredRole: Role | null;
} {
  if (routed.status === 'approved') return { status: 'ready', requiredRole: tier };
  if (routed.status === 'on_hold') {
    return { status: 'exception', requiredRole: routed.requiredRole ?? tier };
  }
  return {
    status: routed.status as Exclude<S, 'approved' | 'on_hold'>,
    requiredRole: routed.requiredRole,
  };
}

const ACTIONS: readonly DecisionAction[] = [
  'approve',
  'hold',
  'reject',
  'request_credit_note',
  'release',
];

/**
 * The decisions this actor may take on this invoice right now: `decide()` asked for each action
 * (with a placeholder reason, since which actions exist does not depend on what the reason says).
 * The UI shows exactly these.
 */
export function allowedDecisions(
  i: Omit<DecideInput, 'action' | 'reason' | 'expectedStatus'>,
): DecisionAction[] {
  return ACTIONS.filter(
    (action) => decide({ ...i, action, reason: 'x', expectedStatus: i.invoice.status }).ok,
  );
}
