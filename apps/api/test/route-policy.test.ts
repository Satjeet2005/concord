import { ROLE_ORDER as CONTRACT_ROLE_ORDER, PolicyConfig } from '@concord/contracts';
import { ROLE_ORDER, route } from '@concord/core';
import { describe, expect, it } from 'vitest';
import policyJson from '../config/policy/ap_policy.json';

describe('routing against the real policy file', () => {
  const policy = PolicyConfig.parse(policyJson);

  it('core and contracts agree on the role order', () => {
    expect([...ROLE_ORDER]).toEqual([...CONTRACT_ROLE_ORDER]);
  });

  it('accepts the parsed PolicyConfig as is (no adapter) and applies its tiers and hold days', () => {
    const inv = { failedReason: null, receivedOn: '2026-12-01' };
    expect(route({ ...inv, totalPaise: 10_000_000 }, [], policy, '2026-12-02')).toMatchObject({
      status: 'ready',
      requiredRole: 'clerk',
    });
    expect(route({ ...inv, totalPaise: 10_000_001 }, [], policy, '2026-12-02')).toMatchObject({
      requiredRole: 'manager',
    });
    const hold = [{ code: 'NO_RECEIPT', severity: 'review' as const }];
    expect(route({ ...inv, totalPaise: 1 }, hold, policy, '2026-12-16').status).toBe('on_hold');
    expect(route({ ...inv, totalPaise: 1 }, hold, policy, '2026-12-17').status).toBe('exception');
  });
});
