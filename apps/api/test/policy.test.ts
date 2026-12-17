import { PolicyConfig, policySources } from '@concord/contracts';
import { describe, expect, it } from 'vitest';

import policyJson from '../config/policy/ap_policy.json';
import policyMd from '../config/policy/ap_policy.md?raw';

/** Clause ids from `### AP-N.M Title` headings, each with the text under it. */
function clauses(md: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = md.split(/^### /m).slice(1);
  for (const part of parts) {
    const [head = '', ...rest] = part.split('\n');
    const id = head.split(' ')[0] ?? '';
    // A section heading (## N.) ends the clause above it.
    const body = rest.join('\n').split(/^## /m)[0] ?? '';
    out.set(id, body.trim());
  }
  return out;
}

describe('policy config (T-07 integration)', () => {
  it('ap_policy.json passes the API zod schema', () => {
    const r = PolicyConfig.safeParse(policyJson);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('carries the PRD defaults', () => {
    const p = PolicyConfig.parse(policyJson);
    expect(p.priceTolerancePct.value).toBe(2);
    expect(p.qtyOverReceivedMilli.value).toBe(0);
    expect(p.taxRoundingPaise.value).toBe(100);
    expect(p.duplicateWindowDays.value).toBe(30);
    expect(p.receiptHoldDays).toEqual({ value: 15, source: 'AP-7.3' });
    expect(p.approvalMatrix.tiers).toEqual([
      { role: 'clerk', maxPaise: 10_000_000 },
      { role: 'manager', maxPaise: 100_000_000 },
      { role: 'cfo', maxPaise: null },
    ]);
    expect(p.bankChangeMinRole.value).toBe('manager');
    expect(p.autoApproveBelowPaise.value).toBe(0);
  });

  it('every rule source exists as a clause in the markdown, with text under it', () => {
    const p = PolicyConfig.parse(policyJson);
    const found = clauses(policyMd);
    expect(found.size).toBeGreaterThan(20);
    for (const id of policySources(p)) {
      expect(found.has(id), `${id} is missing from ap_policy.md`).toBe(true);
      expect(found.get(id)?.length ?? 0, `${id} is empty`).toBeGreaterThan(0);
    }
  });

  it('fails when a rule cites a clause that is not in the markdown', () => {
    const broken = PolicyConfig.parse({
      ...policyJson,
      taxRoundingPaise: { value: 100, source: 'AP-99.9' },
    });
    const found = clauses(policyMd);
    expect(policySources(broken).filter((id) => !found.has(id))).toEqual(['AP-99.9']);
  });
});
