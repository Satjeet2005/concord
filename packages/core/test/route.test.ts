import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  addDays,
  amountAtRisk,
  awaitsDocument,
  type ExceptionView,
  maxRole,
  type RoutePolicy,
  route,
  tierFor,
} from '../src/index';

const POLICY: RoutePolicy = {
  approvalMatrix: {
    tiers: [
      { role: 'clerk', maxPaise: 10_000_000 }, // ₹1,00,000
      { role: 'manager', maxPaise: 100_000_000 }, // ₹10,00,000
      { role: 'cfo', maxPaise: null },
    ],
  },
  bankChangeMinRole: { value: 'manager' },
  autoApproveBelowPaise: { value: 0 },
  receiptHoldDays: { value: 15 },
};

const exc = (
  code: string,
  severity: 'block' | 'review',
  status: ExceptionView['status'] = 'open',
  amountAtRiskPaise = 0,
): ExceptionView => ({ code, severity, status, amountAtRiskPaise });

const BLOCK = exc('QTY_OVER_RECEIVED', 'block');
const REVIEW = exc('PRICE_VARIANCE', 'review');
const HOLD = exc('NO_RECEIPT', 'review');
const BANK = exc('BANK_CHANGED', 'block');

const inv = (
  totalPaise: number,
  over: { failedReason?: string | null; receivedOn?: string } = {},
) => ({
  totalPaise,
  failedReason: over.failedReason ?? null,
  receivedOn: over.receivedOn ?? '2026-12-01',
});
const AS_OF = '2026-12-05';

type Row = {
  name: string;
  total: number;
  exceptions: ExceptionView[];
  policy?: Partial<RoutePolicy>;
  failedReason?: string;
  asOf?: string;
  want: { status: string; requiredRole: string | null };
};

describe('route: every status and every role outcome', () => {
  const rows: Row[] = [
    {
      name: 'a failed invoice is failed with no role',
      total: 5_000_000,
      exceptions: [],
      failedReason: 'UNREADABLE',
      want: { status: 'failed', requiredRole: null },
    },
    {
      name: 'failed wins over any exception',
      total: 5_000_000,
      exceptions: [BLOCK, HOLD],
      failedReason: 'UNREADABLE',
      want: { status: 'failed', requiredRole: null },
    },
    {
      name: 'clean and small is ready for a clerk',
      total: 5_000_000,
      exceptions: [],
      want: { status: 'ready', requiredRole: 'clerk' },
    },
    {
      name: 'clean at exactly the clerk limit is still a clerk',
      total: 10_000_000,
      exceptions: [],
      want: { status: 'ready', requiredRole: 'clerk' },
    },
    {
      name: 'clean one paisa over the clerk limit needs a manager',
      total: 10_000_001,
      exceptions: [],
      want: { status: 'ready', requiredRole: 'manager' },
    },
    {
      name: 'clean at exactly the manager limit is still a manager',
      total: 100_000_000,
      exceptions: [],
      want: { status: 'ready', requiredRole: 'manager' },
    },
    {
      name: 'clean one paisa over the manager limit needs the CFO',
      total: 100_000_001,
      exceptions: [],
      want: { status: 'ready', requiredRole: 'cfo' },
    },
    {
      name: 'a review exception on a small invoice stays with a clerk',
      total: 5_000_000,
      exceptions: [REVIEW],
      want: { status: 'exception', requiredRole: 'clerk' },
    },
    {
      name: 'a review exception on a large invoice needs the CFO',
      total: 200_000_000,
      exceptions: [REVIEW],
      want: { status: 'exception', requiredRole: 'cfo' },
    },
    {
      name: 'a block exception lifts a small invoice to a manager',
      total: 5_000_000,
      exceptions: [BLOCK],
      want: { status: 'exception', requiredRole: 'manager' },
    },
    {
      name: 'a block exception on a large invoice needs the CFO',
      total: 200_000_000,
      exceptions: [BLOCK],
      want: { status: 'exception', requiredRole: 'cfo' },
    },
    {
      name: 'bank change on a small invoice needs a manager',
      total: 5_000_000,
      exceptions: [BANK],
      want: { status: 'exception', requiredRole: 'manager' },
    },
    {
      name: 'bank change follows the policy minimum role (cfo)',
      total: 5_000_000,
      exceptions: [BANK],
      policy: { bankChangeMinRole: { value: 'cfo' } },
      want: { status: 'exception', requiredRole: 'cfo' },
    },
    {
      name: 'bank change never lowers a tier that is already higher',
      total: 200_000_000,
      exceptions: [BANK],
      policy: { bankChangeMinRole: { value: 'manager' } },
      want: { status: 'exception', requiredRole: 'cfo' },
    },
    {
      name: 'only NO_RECEIPT inside the hold is on_hold, at the tier role',
      total: 5_000_000,
      exceptions: [HOLD],
      want: { status: 'on_hold', requiredRole: 'clerk' },
    },
    {
      name: 'on_hold keeps the tier role for a large invoice',
      total: 200_000_000,
      exceptions: [HOLD],
      want: { status: 'on_hold', requiredRole: 'cfo' },
    },
    {
      name: 'NO_RECEIPT plus another code is an exception, not a hold',
      total: 5_000_000,
      exceptions: [HOLD, exc('QTY_OVER_ORDERED', 'block')],
      want: { status: 'exception', requiredRole: 'manager' },
    },
    {
      name: 'NO_RECEIPT on two lines is still only a hold',
      total: 5_000_000,
      exceptions: [HOLD, HOLD],
      want: { status: 'on_hold', requiredRole: 'clerk' },
    },
    {
      name: 'a waived block no longer lifts the role: the tier alone applies',
      total: 5_000_000,
      exceptions: [exc('QTY_OVER_RECEIVED', 'block', 'waived')],
      want: { status: 'exception', requiredRole: 'clerk' },
    },
    {
      name: 'a waived bank change no longer lifts the role',
      total: 5_000_000,
      exceptions: [exc('BANK_CHANGED', 'block', 'waived')],
      want: { status: 'exception', requiredRole: 'clerk' },
    },
    {
      name: 'a waived block with an open review keeps the invoice an exception at the tier role',
      total: 5_000_000,
      exceptions: [exc('QTY_OVER_RECEIVED', 'block', 'waived'), REVIEW],
      want: { status: 'exception', requiredRole: 'clerk' },
    },
    {
      name: 'an open block next to a waived one still lifts the role',
      total: 5_000_000,
      exceptions: [exc('QTY_OVER_RECEIVED', 'block', 'waived'), BANK],
      want: { status: 'exception', requiredRole: 'manager' },
    },
    {
      name: 'a resolved exception counts like a waived one',
      total: 5_000_000,
      exceptions: [exc('QTY_OVER_RECEIVED', 'block', 'resolved')],
      want: { status: 'exception', requiredRole: 'clerk' },
    },
    {
      name: 'an open NO_RECEIPT beside a waived duplicate is still only a hold',
      total: 5_000_000,
      exceptions: [HOLD, exc('DUPLICATE_INVOICE', 'block', 'waived')],
      want: { status: 'on_hold', requiredRole: 'clerk' },
    },
    {
      name: 'NO_RECEIPT on day 15 of the hold is still on_hold',
      total: 5_000_000,
      exceptions: [HOLD],
      asOf: '2026-12-16',
      want: { status: 'on_hold', requiredRole: 'clerk' },
    },
    {
      name: 'NO_RECEIPT on day 16 has expired: an exception for a person, at the tier role',
      total: 5_000_000,
      exceptions: [HOLD],
      asOf: '2026-12-17',
      want: { status: 'exception', requiredRole: 'clerk' },
    },
    {
      name: 'an expired hold on a large invoice needs the CFO',
      total: 200_000_000,
      exceptions: [HOLD],
      asOf: '2027-02-01',
      want: { status: 'exception', requiredRole: 'cfo' },
    },
    {
      name: 'auto-approval is off at 0: a clean invoice is ready',
      total: 1,
      exceptions: [],
      want: { status: 'ready', requiredRole: 'clerk' },
    },
    {
      name: 'auto-approval on: a clean invoice below the threshold is approved by the policy',
      total: 999_999,
      exceptions: [],
      policy: { autoApproveBelowPaise: { value: 1_000_000 } },
      want: { status: 'approved', requiredRole: null },
    },
    {
      name: 'auto-approval is strictly below: at the threshold it is ready',
      total: 1_000_000,
      exceptions: [],
      policy: { autoApproveBelowPaise: { value: 1_000_000 } },
      want: { status: 'ready', requiredRole: 'clerk' },
    },
    {
      name: 'auto-approval never applies when an exception is open',
      total: 100,
      exceptions: [REVIEW],
      policy: { autoApproveBelowPaise: { value: 1_000_000 } },
      want: { status: 'exception', requiredRole: 'clerk' },
    },
    {
      name: 'auto-approval never applies to a hold',
      total: 100,
      exceptions: [HOLD],
      policy: { autoApproveBelowPaise: { value: 1_000_000 } },
      want: { status: 'on_hold', requiredRole: 'clerk' },
    },
  ];

  for (const r of rows) {
    it(r.name, () => {
      const result = route(
        inv(r.total, { failedReason: r.failedReason ?? null }),
        r.exceptions,
        { ...POLICY, ...r.policy },
        r.asOf ?? AS_OF,
      );
      expect({ status: result.status, requiredRole: result.requiredRole }).toEqual(r.want);
    });
  }

  it('auto-approval is attributed to the policy actor', () => {
    const r = route(inv(100), [], { ...POLICY, autoApproveBelowPaise: { value: 1_000 } }, AS_OF);
    expect(r).toMatchObject({ status: 'approved', actor: 'system:policy' });
  });

  it('an invoice with only waived exceptions never becomes ready or approved on its own', () => {
    const r = route(
      inv(100),
      [exc('QTY_OVER_RECEIVED', 'block', 'waived')],
      { ...POLICY, autoApproveBelowPaise: { value: 1_000 } },
      AS_OF,
    );
    expect(r.status).toBe('exception');
  });
});

describe('route: the receipt hold and the date it is given', () => {
  it('reports when the hold ends, receipt date plus the policy days', () => {
    const r = route(inv(100, { receivedOn: '2026-12-01' }), [HOLD], POLICY, '2026-12-02');
    expect(r).toMatchObject({ status: 'on_hold', holdExpiresOn: '2026-12-16' });
  });
  it('adds days across month ends, year ends and leap days', () => {
    expect(addDays('2026-12-25', 15)).toBe('2027-01-09');
    expect(addDays('2028-02-20', 15)).toBe('2028-03-06'); // 2028 is a leap year
    expect(addDays('2027-02-20', 15)).toBe('2027-03-07');
    expect(addDays('2026-12-01', 0)).toBe('2026-12-01');
  });
  it('uses the policy hold days, not a constant', () => {
    const short = { ...POLICY, receiptHoldDays: { value: 3 } };
    expect(route(inv(100), [HOLD], short, '2026-12-04').status).toBe('on_hold');
    expect(route(inv(100), [HOLD], short, '2026-12-05').status).toBe('exception');
  });
  it('an as-of date before the receipt date does not expire a hold', () => {
    expect(route(inv(100, { receivedOn: '2026-12-10' }), [HOLD], POLICY, '2026-12-01').status).toBe(
      'on_hold',
    );
  });
  it('marks an expired hold so the explanation can say why', () => {
    const r = route(inv(100, { receivedOn: '2026-12-01' }), [HOLD], POLICY, '2026-12-17');
    expect(r).toMatchObject({
      status: 'exception',
      holdExpired: true,
      holdExpiredOn: '2026-12-16',
    });
  });
  it('never reads the clock: the same inputs give the same route at any system time', () => {
    const a = route(inv(100), [HOLD], POLICY, AS_OF);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2099-01-01T00:00:00Z'));
      expect(route(inv(100), [HOLD], POLICY, AS_OF)).toEqual(a);
      vi.setSystemTime(new Date('1999-01-01T00:00:00Z'));
      expect(route(inv(100), [HOLD], POLICY, AS_OF)).toEqual(a);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('tierFor and maxRole', () => {
  it('picks the lowest tier whose limit covers the total', () => {
    expect(tierFor(0, POLICY.approvalMatrix.tiers)).toBe('clerk');
    expect(tierFor(10_000_000, POLICY.approvalMatrix.tiers)).toBe('clerk');
    expect(tierFor(10_000_001, POLICY.approvalMatrix.tiers)).toBe('manager');
    expect(tierFor(Number.MAX_SAFE_INTEGER, POLICY.approvalMatrix.tiers)).toBe('cfo');
  });
  it('maxRole returns the higher of two roles', () => {
    expect(maxRole('clerk', 'manager')).toBe('manager');
    expect(maxRole('cfo', 'manager')).toBe('cfo');
    expect(maxRole('clerk', 'clerk')).toBe('clerk');
  });
});

describe('amountAtRisk', () => {
  it('is the smaller of the invoice total and the sum of open exception amounts', () => {
    expect(
      amountAtRisk(100_000, [
        exc('A', 'block', 'open', 30_000),
        exc('B', 'review', 'open', 20_000),
      ]),
    ).toBe(50_000);
    expect(
      amountAtRisk(40_000, [exc('A', 'block', 'open', 30_000), exc('B', 'review', 'open', 20_000)]),
    ).toBe(40_000);
  });
  it('ignores waived and resolved exceptions, and is 0 with none', () => {
    expect(
      amountAtRisk(100_000, [
        exc('A', 'block', 'waived', 30_000),
        exc('B', 'block', 'resolved', 9),
      ]),
    ).toBe(0);
    expect(amountAtRisk(100_000, [])).toBe(0);
  });
});

describe('route (properties)', () => {
  const severity = fc.constantFrom('block', 'review');
  const status = fc.constantFrom('open', 'open', 'waived', 'resolved');
  const code = fc.constantFrom(
    'NO_RECEIPT',
    'BANK_CHANGED',
    'PRICE_VARIANCE',
    'QTY_OVER_RECEIVED',
    'DUPLICATE_INVOICE',
  );
  const excs = fc
    .array(fc.record({ code, severity, status, amountAtRiskPaise: fc.nat({ max: 1_000_000 }) }), {
      maxLength: 6,
    })
    .map((list) =>
      // NO_RECEIPT is a review in the catalogue; the generator must not invent a blocking one
      list.map((e) => (e.code === 'NO_RECEIPT' ? { ...e, severity: 'review' as const } : e)),
    ) as fc.Arbitrary<ExceptionView[]>;
  const total = fc.integer({ min: 0, max: 500_000_000 });
  const asOf = fc.constantFrom('2026-12-02', '2026-12-16', '2026-12-17', '2027-06-01');

  it('any open exception means the invoice is never ready or approved', async () => {
    await fc.assert(
      fc.property(total, excs, asOf, (t, e, d) => {
        const r = route(inv(t), e, POLICY, d);
        if (e.some((x) => x.status === 'open'))
          expect(['ready', 'approved']).not.toContain(r.status);
        if (e.length > 0) expect(['ready', 'approved']).not.toContain(r.status);
      }),
    );
  });
  it('the required role is never below the amount tier, and an open block is never below a manager', async () => {
    const order = ['clerk', 'manager', 'cfo'];
    await fc.assert(
      fc.property(total, excs, asOf, (t, e, d) => {
        const r = route(inv(t), e, POLICY, d);
        if (r.requiredRole === null) return;
        const tier = tierFor(t, POLICY.approvalMatrix.tiers);
        expect(order.indexOf(r.requiredRole)).toBeGreaterThanOrEqual(order.indexOf(tier));
        if (
          r.status === 'exception' &&
          e.some((x) => x.status === 'open' && x.severity === 'block')
        ) {
          expect(order.indexOf(r.requiredRole)).toBeGreaterThanOrEqual(1);
        }
      }),
    );
  });
  it('a larger total never lowers the required role', async () => {
    const order = ['clerk', 'manager', 'cfo'];
    await fc.assert(
      fc.property(total, total, excs, asOf, (a, b, e, d) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const rl = route(inv(lo), e, POLICY, d).requiredRole;
        const rh = route(inv(hi), e, POLICY, d).requiredRole;
        if (rl && rh) expect(order.indexOf(rh)).toBeGreaterThanOrEqual(order.indexOf(rl));
      }),
    );
  });
  it('the order of the exceptions never changes the route', async () => {
    await fc.assert(
      fc.property(total, excs, asOf, (t, e, d) => {
        expect(route(inv(t), [...e].reverse(), POLICY, d)).toEqual(route(inv(t), e, POLICY, d));
      }),
    );
  });
});

describe('route: a document of the vendor failed in this batch (AWAITING_DOCUMENT)', () => {
  const waiting = (
    total: number,
    e: ExceptionView[] = [],
    over: Partial<ReturnType<typeof inv>> = {},
  ) => route({ ...inv(total), awaitingDocument: true, ...over }, e, POLICY, AS_OF);

  it('an invoice with no exceptions is held, not ready (the c_0073 shape: a duplicate whose original failed)', () => {
    expect(waiting(5_000_000)).toEqual({
      status: 'on_hold',
      requiredRole: 'clerk',
      awaitingDocument: true,
    });
  });
  it('and not auto-approved either', () => {
    const policy = { ...POLICY, autoApproveBelowPaise: { value: 10_000_000 } };
    const r = route({ ...inv(5_000_000), awaitingDocument: true }, [], policy, AS_OF);
    expect(r).toMatchObject({ status: 'on_hold', awaitingDocument: true });
    expect(route(inv(5_000_000), [], policy, AS_OF).status).toBe('approved');
  });
  it('the hold has no expiry: it does not run out with the days', () => {
    expect(waiting(5_000_000, [], { receivedOn: '2020-01-01' })).toMatchObject({
      status: 'on_hold',
      awaitingDocument: true,
    });
  });
  it('the required role is the amount tier', () => {
    expect(waiting(200_000_000)).toMatchObject({ requiredRole: 'cfo' });
  });
  it('an invoice that already has an exception goes to a person as before', () => {
    expect(waiting(5_000_000, [REVIEW])).toEqual(route(inv(5_000_000), [REVIEW], POLICY, AS_OF));
    expect(waiting(5_000_000, [BLOCK])).toEqual(route(inv(5_000_000), [BLOCK], POLICY, AS_OF));
  });
  it('a waived exception still keeps it out of ready, and the missing document holds it', () => {
    expect(waiting(5_000_000, [exc('PRICE_VARIANCE', 'review', 'waived')])).toMatchObject({
      status: 'exception',
    });
  });
  it('a receipt hold keeps its own expiry', () => {
    expect(waiting(5_000_000, [HOLD])).toMatchObject({
      status: 'on_hold',
      holdExpiresOn: '2026-12-16',
    });
  });
  it('an invoice that itself failed stays failed', () => {
    expect(waiting(5_000_000, [], { failedReason: 'PROVIDER_QUOTA' })).toEqual({
      status: 'failed',
      requiredRole: null,
    });
  });
  it('without the flag nothing changes', () => {
    expect(route({ ...inv(5_000_000), awaitingDocument: false }, [], POLICY, AS_OF)).toEqual(
      route(inv(5_000_000), [], POLICY, AS_OF),
    );
  });
});

describe('awaitsDocument: which invoices a failed document holds (decision 0045)', () => {
  const failedOf = (...g: (string | null)[]) => g.map((gstin) => ({ vendorGstin: gstin }));
  it('holds only the vendor of an attributed failed document', () => {
    expect(awaitsDocument('29AAA', failedOf('29AAA'))).toBe(true);
    expect(awaitsDocument('29BBB', failedOf('29AAA'))).toBe(false);
  });
  it('an unattributable failed document holds every invoice, with or without a supplier', () => {
    expect(awaitsDocument('29BBB', failedOf(null))).toBe(true);
    expect(awaitsDocument(null, failedOf(null))).toBe(true);
  });
  it('nothing failed holds nothing', () => {
    expect(awaitsDocument('29AAA', [])).toBe(false);
    expect(awaitsDocument(null, [])).toBe(false);
  });
  it('an invoice with no supplier is not held by an attributed failure of someone else', () => {
    expect(awaitsDocument(null, failedOf('29AAA'))).toBe(false);
  });
});
