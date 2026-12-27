import { allowedDecisions, type DecisionAction, decide, type HoldReason } from '@concord/core';
import type { Role } from './types';

export type ActionState =
  /** Core offers it to this person. `waive`: approving passes open blocking exceptions. */
  | { state: 'allowed'; waive: boolean }
  /** The status allows it but this role may not: shown disabled with core's reason. */
  | { state: 'blocked'; reason: string }
  /** The status does not allow it at all (a 409 whoever asks): not offered. */
  | { state: 'hidden' };

export type DecisionInputs = {
  status: string;
  requiredRole: Role | null;
  totalPaise: number | null;
  holdReason?: HoldReason | null | undefined;
  exceptions: readonly {
    id: string;
    code: string;
    severity: 'block' | 'review';
    status: 'open' | 'resolved' | 'waived';
  }[];
  role: Role;
};

const ACTIONS: DecisionAction[] = ['approve', 'hold', 'reject', 'request_credit_note', 'release'];

/**
 * What each action does for this person on this invoice. Which actions exist comes from core's
 * `allowedDecisions()` for the signed-in role. An action it leaves out is either not possible from
 * this status at all (hidden) or possible for a higher role (the same call for the top role lists it):
 * that one is shown disabled with core's own reason from `decide()`. No rule is written here.
 * `approvalLimitPaise` is left open: `requiredRole` is the tier the total needs, and the server still
 * checks the limit and answers 403 if it differs.
 */
export function availableDecisions(i: DecisionInputs): Record<DecisionAction, ActionState> {
  const base = {
    invoice: {
      status: i.status,
      requiredRole: i.requiredRole,
      totalPaise: i.totalPaise ?? 0,
      holdReason: i.holdReason ?? null,
    },
    exceptions: i.exceptions,
  };
  const as = (role: Role) => ({ role, approvalLimitPaise: null });
  const mine = new Set(allowedDecisions({ ...base, actor: as(i.role) }));
  const top = new Set(allowedDecisions({ ...base, actor: as('cfo') }));
  const out = {} as Record<DecisionAction, ActionState>;
  for (const action of ACTIONS) {
    if (mine.has(action)) {
      const r = decide({
        ...base,
        action,
        reason: 'availability check',
        expectedStatus: i.status,
        actor: as(i.role),
      });
      out[action] = { state: 'allowed', waive: r.ok && r.waive.length > 0 };
    } else if (top.has(action)) {
      const r = decide({
        ...base,
        action,
        reason: 'availability check',
        expectedStatus: i.status,
        actor: as(i.role),
      });
      out[action] = {
        state: 'blocked',
        reason: r.ok ? 'Not available to your role.' : r.message,
      };
    } else out[action] = { state: 'hidden' };
  }
  return out;
}
