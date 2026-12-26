import type { RoutePolicy } from '@concord/core';
import policy from '../../config/policy/ap_policy.json';

/** The part of the AP policy that routing reads, from the committed policy file. */
export const routePolicy = {
  approvalMatrix: policy.approvalMatrix,
  bankChangeMinRole: policy.bankChangeMinRole,
  autoApproveBelowPaise: policy.autoApproveBelowPaise,
  receiptHoldDays: policy.receiptHoldDays,
} as RoutePolicy;

export const taxRoundingPaise = policy.taxRoundingPaise.value;
