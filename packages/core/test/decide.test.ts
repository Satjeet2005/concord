import { describe, expect, it } from 'vitest';
import { type DecideInput, decide } from '../src/index';

const exc = (code: string, severity: 'block' | 'review', status = 'open', id = `e_${code}`) => ({
  id,
  code,
  severity,
  status: status as 'open' | 'resolved' | 'waived',
});

const base = (o: Partial<DecideInput> = {}): DecideInput => ({
  action: 'approve',
  reason: null,
  expectedStatus: 'ready',
  invoice: { status: 'ready', requiredRole: 'clerk', totalPaise: 50_000 },
  exceptions: [],
  actor: { role: 'clerk', approvalLimitPaise: 10_000_000 },
  ...o,
});

const fail = (r: ReturnType<typeof decide>) => (r.ok ? null : r.code);

describe('decide: transitions', () => {
  it('approves a ready invoice', () => {
    expect(decide(base())).toEqual({ ok: true, nextStatus: 'approved', waive: [] });
  });

  it('approves an exception invoice that has only review exceptions', () => {
    const r = decide(
      base({
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'clerk', totalPaise: 50_000 },
        exceptions: [exc('PRICE_VARIANCE', 'review')],
      }),
    );
    expect(r).toEqual({ ok: true, nextStatus: 'approved', waive: [] });
  });

  it.each(['approved', 'rejected', 'failed', 'on_hold', 'extracted'])(
    'does not approve from %s',
    (status) => {
      const r = decide(
        base({ expectedStatus: status, invoice: { status, requiredRole: 'clerk', totalPaise: 1 } }),
      );
      expect(fail(r)).toBe('INVALID_STATE');
    },
  );

  it.each(['ready', 'exception', 'on_hold'])('rejects from %s with a reason', (status) => {
    const r = decide(
      base({
        action: 'reject',
        reason: 'wrong vendor',
        expectedStatus: status,
        invoice: { status, requiredRole: 'clerk', totalPaise: 1 },
      }),
    );
    expect(r).toEqual({ ok: true, nextStatus: 'rejected', waive: [] });
  });

  it('does not reject an approved invoice', () => {
    const r = decide(
      base({
        action: 'reject',
        reason: 'x',
        expectedStatus: 'approved',
        invoice: { status: 'approved', requiredRole: null, totalPaise: 1 },
      }),
    );
    expect(fail(r)).toBe('INVALID_STATE');
  });

  it('holds from ready or exception, never from on_hold', () => {
    for (const status of ['ready', 'exception']) {
      const r = decide(
        base({
          action: 'hold',
          reason: 'waiting for the vendor',
          expectedStatus: status,
          invoice: { status, requiredRole: 'clerk', totalPaise: 1 },
        }),
      );
      expect(r).toEqual({ ok: true, nextStatus: 'on_hold', waive: [], holdReason: 'MANUAL' });
    }
    const r = decide(
      base({
        action: 'hold',
        reason: 'again',
        expectedStatus: 'on_hold',
        invoice: { status: 'on_hold', requiredRole: 'clerk', totalPaise: 1 },
      }),
    );
    expect(fail(r)).toBe('INVALID_STATE');
  });

  it('409 INVALID_STATE when expectedStatus is stale, before any other check', () => {
    const r = decide(
      base({ expectedStatus: 'exception', actor: { role: 'clerk', approvalLimitPaise: 0 } }),
    );
    expect(fail(r)).toBe('INVALID_STATE');
  });
});

describe('decide: reasons', () => {
  it.each(['hold', 'reject', 'request_credit_note'] as const)('%s needs a reason', (action) => {
    const r = decide(
      base({
        action,
        reason: '  ',
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'clerk', totalPaise: 1 },
        exceptions: [exc('PRICE_VARIANCE', 'review')],
      }),
    );
    expect(fail(r)).toBe('VALIDATION_FAILED');
  });

  it('a plain approve needs no reason', () => {
    expect(decide(base({ reason: null })).ok).toBe(true);
  });
});

describe('decide: roles and limits', () => {
  it('403 when the actor is below the required role', () => {
    const r = decide(
      base({ invoice: { status: 'ready', requiredRole: 'manager', totalPaise: 50_000 } }),
    );
    expect(fail(r)).toBe('FORBIDDEN_ROLE');
  });

  it('a higher role is enough', () => {
    const r = decide(
      base({
        invoice: { status: 'ready', requiredRole: 'manager', totalPaise: 50_000 },
        actor: { role: 'cfo', approvalLimitPaise: null },
      }),
    );
    expect(r.ok).toBe(true);
  });

  it('403 when the total is above the actor limit, and ok at exactly the limit', () => {
    const over = decide(
      base({
        invoice: { status: 'ready', requiredRole: 'clerk', totalPaise: 10_000_001 },
        actor: { role: 'clerk', approvalLimitPaise: 10_000_000 },
      }),
    );
    expect(fail(over)).toBe('FORBIDDEN_ROLE');
    const at = decide(
      base({
        invoice: { status: 'ready', requiredRole: 'clerk', totalPaise: 10_000_000 },
        actor: { role: 'clerk', approvalLimitPaise: 10_000_000 },
      }),
    );
    expect(at.ok).toBe(true);
  });

  it('a null limit means no limit', () => {
    const r = decide(
      base({
        invoice: { status: 'ready', requiredRole: 'cfo', totalPaise: 9_000_000_000 },
        actor: { role: 'cfo', approvalLimitPaise: null },
      }),
    );
    expect(r.ok).toBe(true);
  });
});

describe('decide: block exceptions and waivers', () => {
  const blocked = (role: 'clerk' | 'manager' | 'cfo', reason: string | null) =>
    decide(
      base({
        reason,
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'manager', totalPaise: 50_000 },
        exceptions: [
          exc('QTY_OVER_RECEIVED', 'block', 'open', 'e1'),
          exc('PRICE_VARIANCE', 'review', 'open', 'e2'),
        ],
        actor: { role, approvalLimitPaise: null },
      }),
    );

  it('a manager waives the open block exceptions, with a reason, and approves', () => {
    expect(blocked('manager', 'receipt will follow')).toEqual({
      ok: true,
      nextStatus: 'approved',
      waive: ['e1'],
    });
  });

  it('a waiver without a reason is a validation error', () => {
    expect(fail(blocked('manager', null))).toBe('VALIDATION_FAILED');
  });

  it('a clerk cannot approve past an open block exception', () => {
    expect(fail(blocked('clerk', 'please'))).toBe('FORBIDDEN_ROLE');
  });

  it('an already waived block exception needs no waiver', () => {
    const r = decide(
      base({
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'clerk', totalPaise: 50_000 },
        exceptions: [exc('QTY_OVER_RECEIVED', 'block', 'waived')],
      }),
    );
    expect(r).toEqual({ ok: true, nextStatus: 'approved', waive: [] });
  });
});

describe('decide: request_credit_note', () => {
  const credit = (
    codes: Array<[string, 'block' | 'review']>,
    role: 'clerk' | 'manager' = 'clerk',
  ) =>
    decide(
      base({
        action: 'request_credit_note',
        reason: 'billed above the PO price',
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'clerk', totalPaise: 50_000 },
        exceptions: codes.map(([c, s], i) => exc(c, s, 'open', `e${i}`)),
        actor: { role, approvalLimitPaise: null },
      }),
    );

  it('holds the invoice with the reason CREDIT_NOTE_REQUESTED where an exception allows it', () => {
    expect(credit([['PRICE_VARIANCE', 'review']])).toEqual({
      ok: true,
      nextStatus: 'on_hold',
      waive: [],
      holdReason: 'CREDIT_NOTE_REQUESTED',
    });
  });

  it('is never an approval, and waives nothing', () => {
    const r = credit([['QTY_OVER_ORDERED', 'block']]);
    expect(r).toMatchObject({ ok: true, nextStatus: 'on_hold', waive: [] });
  });

  it.each(['BANK_CHANGED', 'DUPLICATE_INVOICE'])('is refused where only %s is open', (code) => {
    expect(fail(credit([[code, 'block']]))).toBe('INVALID_STATE');
  });

  it('is refused when no exception is open', () => {
    expect(fail(credit([]))).toBe('INVALID_STATE');
  });

  it('ignores resolved and waived exceptions', () => {
    const r = decide(
      base({
        action: 'request_credit_note',
        reason: 'x',
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'clerk', totalPaise: 1 },
        exceptions: [exc('PRICE_VARIANCE', 'review', 'waived')],
      }),
    );
    expect(fail(r)).toBe('INVALID_STATE');
  });

  it('still needs the required role', () => {
    const r = decide(
      base({
        action: 'request_credit_note',
        reason: 'x',
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'manager', totalPaise: 1 },
        exceptions: [exc('PRICE_VARIANCE', 'review')],
      }),
    );
    expect(fail(r)).toBe('FORBIDDEN_ROLE');
  });
});

describe('decide: hold is open to every role', () => {
  const held = (action: 'hold' | 'reject') =>
    decide(
      base({
        action,
        reason: 'stop payment',
        expectedStatus: 'exception',
        invoice: { status: 'exception', requiredRole: 'cfo', totalPaise: 900_000_000 },
        exceptions: [exc('PRICE_VARIANCE', 'review')],
        actor: { role: 'clerk', approvalLimitPaise: 10_000_000 },
      }),
    );
  it('a clerk can hold a CFO-tier invoice above their limit', () => {
    expect(held('hold')).toEqual({
      ok: true,
      nextStatus: 'on_hold',
      waive: [],
      holdReason: 'MANUAL',
    });
  });
  it('a clerk still cannot reject it', () => {
    expect(fail(held('reject'))).toBe('FORBIDDEN_ROLE');
  });
  it('a hold still needs a reason and a valid state', () => {
    expect(fail(decide(base({ action: 'hold', reason: null })))).toBe('VALIDATION_FAILED');
    expect(
      fail(
        decide(
          base({
            action: 'hold',
            reason: 'x',
            expectedStatus: 'on_hold',
            invoice: { status: 'on_hold', requiredRole: 'cfo', totalPaise: 1 },
          }),
        ),
      ),
    ).toBe('INVALID_STATE');
  });
});
