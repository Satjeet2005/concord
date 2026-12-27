import { type DecisionAction, decide } from '@concord/core';
import type { Role } from './types';

export type ActionState =
  /** Core accepts it from this status for this person. `waive`: approving passes open blocking exceptions. */
  | { state: 'allowed'; waive: boolean }
  /** The status allows it but this role may not: shown disabled with core's reason. */
  | { state: 'blocked'; reason: string }
  /** The status does not allow it at all (a 409 whoever asks): not offered. */
  | { state: 'hidden' };

export type DecisionInputs = {
  status: string;
  requiredRole: Role | null;
  totalPaise: number | null;
  exceptions: readonly {
    id: string;
    code: string;
    severity: 'block' | 'review';
    status: 'open' | 'resolved' | 'waived';
  }[];
  role: Role;
};

const ACTIONS: DecisionAction[] = ['approve', 'hold', 'reject', 'request_credit_note'];

/**
 * What each action does for this person on this invoice, asked of core's own `decide()` with a
 * placeholder reason (a reason never changes whether an action is available). The transition and role
 * rules therefore live in one place. `approvalLimitPaise` is left open: `requiredRole` is already the
 * tier the total needs, and the server still checks the limit and answers 403 if it differs.
 */
export function availableDecisions(i: DecisionInputs): Record<DecisionAction, ActionState> {
  const out = {} as Record<DecisionAction, ActionState>;
  for (const action of ACTIONS) {
    const r = decide({
      action,
      reason: 'availability check',
      expectedStatus: i.status,
      invoice: { status: i.status, requiredRole: i.requiredRole, totalPaise: i.totalPaise ?? 0 },
      exceptions: i.exceptions,
      actor: { role: i.role, approvalLimitPaise: null },
    });
    out[action] = r.ok
      ? { state: 'allowed', waive: r.waive.length > 0 }
      : r.code === 'INVALID_STATE'
        ? { state: 'hidden' }
        : { state: 'blocked', reason: r.message };
  }
  return out;
}
