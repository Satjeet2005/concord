import { describe, expect, it } from 'vitest';
import { PolicyConfig, policySources } from '../src/index';

const good = {
  version: '2026-12-01',
  priceTolerancePct: { value: 2, source: 'AP-4.2' },
  qtyOverReceivedMilli: { value: 0, source: 'AP-4.3' },
  taxRoundingPaise: { value: 100, source: 'AP-5.1' },
  duplicateWindowDays: { value: 30, source: 'AP-6.1' },
  receiptHoldDays: { value: 15, source: 'AP-7.3' },
  approvalMatrix: {
    source: 'AP-7.1',
    tiers: [
      { role: 'clerk', maxPaise: 10000000 },
      { role: 'manager', maxPaise: 100000000 },
      { role: 'cfo', maxPaise: null },
    ],
  },
  bankChangeMinRole: { value: 'manager', source: 'AP-8.2' },
  autoApproveBelowPaise: { value: 0, source: 'AP-7.4' },
};
// biome-ignore lint/suspicious/noExplicitAny: tests set deliberately invalid values
const clone = () => JSON.parse(JSON.stringify(good)) as Record<string, any>;

describe('PolicyConfig', () => {
  it('accepts the PRD policy', () => {
    expect(PolicyConfig.safeParse(good).success).toBe(true);
  });

  it('lists every clause id the rules cite, once each, in a stable order', () => {
    expect(policySources(PolicyConfig.parse(good))).toEqual([
      'AP-4.2',
      'AP-4.3',
      'AP-5.1',
      'AP-6.1',
      'AP-7.1',
      'AP-7.3',
      'AP-7.4',
      'AP-8.2',
    ]);
  });

  it('rejects a rule with no source or a malformed clause id', () => {
    const a = clone();
    delete a.priceTolerancePct.source;
    expect(PolicyConfig.safeParse(a).success).toBe(false);
    for (const bad of ['4.2', 'AP4.2', 'AP-4', 'ap-4.2', 'AP-4.2.1']) {
      const b = clone();
      b.taxRoundingPaise.source = bad;
      expect(PolicyConfig.safeParse(b).success, bad).toBe(false);
    }
  });

  it('rejects floats and negatives in money, quantity and day fields', () => {
    for (const [key, value] of [
      ['taxRoundingPaise', 99.5],
      ['taxRoundingPaise', -1],
      ['qtyOverReceivedMilli', -1],
      ['duplicateWindowDays', 0],
      ['receiptHoldDays', 0],
      ['receiptHoldDays', 1.5],
      ['autoApproveBelowPaise', 1.5],
    ] as const) {
      const c = clone();
      c[key].value = value;
      expect(PolicyConfig.safeParse(c).success, `${key}=${value}`).toBe(false);
    }
  });

  it('rejects an unknown key and an unknown role', () => {
    expect(PolicyConfig.safeParse({ ...good, surprise: 1 }).success).toBe(false);
    const c = clone();
    c.bankChangeMinRole.value = 'director';
    expect(PolicyConfig.safeParse(c).success).toBe(false);
  });

  it('requires tiers in rising order of role and limit, with the open tier last', () => {
    const swap = clone();
    swap.approvalMatrix.tiers.reverse();
    expect(PolicyConfig.safeParse(swap).success).toBe(false);

    const noOpen = clone();
    noOpen.approvalMatrix.tiers[2].maxPaise = 500000000;
    expect(PolicyConfig.safeParse(noOpen).success).toBe(false);

    const flat = clone();
    flat.approvalMatrix.tiers[1].maxPaise = 10000000;
    expect(PolicyConfig.safeParse(flat).success).toBe(false);

    const dup = clone();
    dup.approvalMatrix.tiers[1].role = 'clerk';
    expect(PolicyConfig.safeParse(dup).success).toBe(false);

    const early = clone();
    early.approvalMatrix.tiers[0].maxPaise = null;
    expect(PolicyConfig.safeParse(early).success).toBe(false);
  });
});
