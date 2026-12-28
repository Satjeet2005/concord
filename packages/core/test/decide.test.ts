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

// ---- release (decision 0042) ----
import { allowedDecisions, ROLE_ORDER, type Role, releasedStatus } from '../src/index';

type Hold = 'AWAITING_RECEIPT' | 'AWAITING_DOCUMENT' | 'MANUAL' | 'CREDIT_NOTE_REQUESTED';
const held = (holdReason: Hold | null, o: Partial<DecideInput> = {}): DecideInput =>
  base({
    action: 'release',
    reason: 'checked with the vendor',
    expectedStatus: 'on_hold',
    invoice: { status: 'on_hold', requiredRole: 'cfo', totalPaise: 5_000_000, holdReason },
    actor: { role: 'clerk', approvalLimitPaise: 100 },
    ...o,
  });

describe('decide: release', () => {
  // Every hold reason x every role: who may release, and what happens.
  const table: [Hold, Role, 'ok' | 'INVALID_STATE' | 'FORBIDDEN_ROLE'][] = [
    ['MANUAL', 'clerk', 'ok'],
    ['MANUAL', 'manager', 'ok'],
    ['MANUAL', 'cfo', 'ok'],
    ['CREDIT_NOTE_REQUESTED', 'clerk', 'FORBIDDEN_ROLE'],
    ['CREDIT_NOTE_REQUESTED', 'manager', 'ok'],
    ['CREDIT_NOTE_REQUESTED', 'cfo', 'ok'],
    ['AWAITING_RECEIPT', 'clerk', 'INVALID_STATE'],
    ['AWAITING_RECEIPT', 'manager', 'INVALID_STATE'],
    ['AWAITING_RECEIPT', 'cfo', 'INVALID_STATE'],
    // The system holds an invoice while a document of its vendor in the batch has failed; a manager
    // may release it (decision 0045), a clerk may not.
    ['AWAITING_DOCUMENT', 'clerk', 'FORBIDDEN_ROLE'],
    ['AWAITING_DOCUMENT', 'manager', 'ok'],
    ['AWAITING_DOCUMENT', 'cfo', 'ok'],
  ];
  it.each(table)('%s released by %s: %s', (reason, role, want) => {
    const r = decide(held(reason, { actor: { role, approvalLimitPaise: 1 } }));
    if (want === 'ok') expect(r).toEqual({ ok: true, nextStatus: 'reroute', waive: [] });
    else expect(fail(r)).toBe(want);
  });

  it('ignores the invoice tier and the actor limit: letting a payment go back to review is not an approval', () => {
    expect(decide(held('MANUAL')).ok).toBe(true);
  });

  it('needs a reason, and a blank one is no reason', () => {
    expect(fail(decide(held('MANUAL', { reason: null })))).toBe('VALIDATION_FAILED');
    expect(fail(decide(held('MANUAL', { reason: '   ' })))).toBe('VALIDATION_FAILED');
  });

  it.each(['ready', 'exception', 'approved', 'rejected', 'failed'])(
    'is impossible from %s, whoever asks',
    (status) => {
      const r = decide(
        held('MANUAL', {
          expectedStatus: status,
          invoice: { status, requiredRole: 'clerk', totalPaise: 1, holdReason: null },
          actor: { role: 'cfo', approvalLimitPaise: null },
        }),
      );
      expect(fail(r)).toBe('INVALID_STATE');
    },
  );

  it('a hold reason on an invoice that is not on_hold changes nothing', () => {
    const r = decide(
      held('MANUAL', {
        expectedStatus: 'ready',
        invoice: { status: 'ready', requiredRole: 'clerk', totalPaise: 1, holdReason: 'MANUAL' },
      }),
    );
    expect(fail(r)).toBe('INVALID_STATE');
  });

  it('an on_hold invoice with no known hold reason cannot be released', () => {
    expect(fail(decide(held(null)))).toBe('INVALID_STATE');
  });

  it('409 on a stale expectedStatus', () => {
    expect(fail(decide(held('MANUAL', { expectedStatus: 'exception' })))).toBe('INVALID_STATE');
  });

  it('a released invoice still needs the role its total requires to be approved', () => {
    // Released: routed back to `ready` with the tier the total needs (manager here).
    const afterRelease = (role: Role) =>
      decide(
        base({
          expectedStatus: 'ready',
          invoice: { status: 'ready', requiredRole: 'manager', totalPaise: 500_000 },
          actor: { role, approvalLimitPaise: null },
        }),
      );
    expect(fail(afterRelease('clerk'))).toBe('FORBIDDEN_ROLE');
    expect(afterRelease('manager').ok).toBe(true);
    expect(afterRelease('cfo').ok).toBe(true);
  });
});

describe('releasedStatus: where a released invoice goes', () => {
  it('keeps ready and exception as routed', () => {
    expect(releasedStatus({ status: 'ready', requiredRole: 'manager' }, 'clerk')).toEqual({
      status: 'ready',
      requiredRole: 'manager',
    });
    expect(releasedStatus({ status: 'exception', requiredRole: 'cfo' }, 'clerk')).toEqual({
      status: 'exception',
      requiredRole: 'cfo',
    });
  });
  it('is never touchless: an auto-approval becomes ready, for the tier', () => {
    expect(releasedStatus({ status: 'approved', requiredRole: null }, 'manager')).toEqual({
      status: 'ready',
      requiredRole: 'manager',
    });
  });
  it('never goes back to waiting: an expired or running receipt hold is an exception', () => {
    expect(releasedStatus({ status: 'on_hold', requiredRole: 'clerk' }, 'clerk').status).toBe(
      'exception',
    );
  });
  it('a failed invoice stays failed', () => {
    expect(releasedStatus({ status: 'failed', requiredRole: null }, 'clerk').status).toBe('failed');
  });
});

describe('decide: AWAITING_DOCUMENT hold', () => {
  const held2 = (o: Partial<DecideInput> = {}) =>
    base({
      action: 'release',
      reason: 'the failed document is not an invoice',
      expectedStatus: 'on_hold',
      invoice: {
        status: 'on_hold',
        requiredRole: 'clerk',
        totalPaise: 5000,
        holdReason: 'AWAITING_DOCUMENT',
      },
      actor: { role: 'manager', approvalLimitPaise: null },
      ...o,
    });
  it('a manager releases it with a reason; the invoice is routed again, never approved', () => {
    expect(decide(held2())).toEqual({ ok: true, nextStatus: 'reroute', waive: [] });
  });
  it('a release needs a reason', () => {
    expect(fail(decide(held2({ reason: ' ' })))).toBe('VALIDATION_FAILED');
  });
  it('a clerk cannot release it, whatever their limit', () => {
    expect(fail(decide(held2({ actor: { role: 'clerk', approvalLimitPaise: null } })))).toBe(
      'FORBIDDEN_ROLE',
    );
  });
  it('it cannot be approved or held while it waits; it can be rejected', () => {
    for (const action of ['approve', 'hold', 'request_credit_note'] as const) {
      expect(fail(decide(held2({ action })))).toBe('INVALID_STATE');
    }
    expect(decide(held2({ action: 'reject' })).ok).toBe(true);
  });
});

describe('allowedDecisions', () => {
  const inv = (status: string, holdReason: Hold | null = null, requiredRole: Role = 'clerk') => ({
    status,
    requiredRole,
    totalPaise: 1000,
    holdReason,
  });
  const as = (role: Role) => ({ role, approvalLimitPaise: null });

  it('a ready invoice: approve, hold, reject', () => {
    expect(allowedDecisions({ invoice: inv('ready'), exceptions: [], actor: as('clerk') })).toEqual(
      ['approve', 'hold', 'reject'],
    );
  });
  it('a clerk may hold but not reject a CFO-tier invoice', () => {
    const got = allowedDecisions({
      invoice: inv('ready', null, 'cfo'),
      exceptions: [],
      actor: as('clerk'),
    });
    expect(got).toEqual(['hold']);
  });
  it('a hold for a missing document: a manager may release or reject, a clerk only reject', () => {
    const wait = inv('on_hold', 'AWAITING_DOCUMENT');
    expect(allowedDecisions({ invoice: wait, exceptions: [], actor: as('manager') })).toEqual([
      'reject',
      'release',
    ]);
    expect(allowedDecisions({ invoice: wait, exceptions: [], actor: as('clerk') })).toEqual([
      'reject',
    ]);
  });
  it('a manual hold: release (any role) and reject', () => {
    expect(
      allowedDecisions({ invoice: inv('on_hold', 'MANUAL'), exceptions: [], actor: as('clerk') }),
    ).toEqual(['reject', 'release']);
    // ...but a clerk cannot reject what needs a manager, and can still release it
    expect(
      allowedDecisions({
        invoice: inv('on_hold', 'MANUAL', 'manager'),
        exceptions: [],
        actor: as('clerk'),
      }),
    ).toEqual(['release']);
    expect(
      allowedDecisions({ invoice: inv('on_hold', 'MANUAL'), exceptions: [], actor: as('manager') }),
    ).toEqual(['reject', 'release']);
  });
  it('a credit-note hold: release only from a manager up', () => {
    const go = (role: Role) =>
      allowedDecisions({
        invoice: inv('on_hold', 'CREDIT_NOTE_REQUESTED', 'manager'),
        exceptions: [],
        actor: as(role),
      });
    expect(go('clerk')).toEqual([]);
    expect(go('manager')).toEqual(['reject', 'release']);
  });
  it('a receipt hold is system-managed: no release', () => {
    for (const role of ROLE_ORDER) {
      expect(
        allowedDecisions({
          invoice: inv('on_hold', 'AWAITING_RECEIPT'),
          exceptions: [],
          actor: as(role),
        }),
      ).not.toContain('release');
    }
  });
  it('offers request_credit_note only while an open exception allows it', () => {
    const got = allowedDecisions({
      invoice: inv('exception', null, 'clerk'),
      exceptions: [exc('PRICE_VARIANCE', 'review')],
      actor: as('clerk'),
    });
    expect(got).toContain('request_credit_note');
    expect(got).not.toContain('release');
  });
  it('agrees with decide() for every action', () => {
    for (const status of ['ready', 'exception', 'on_hold', 'approved'])
      for (const hr of [null, 'MANUAL', 'CREDIT_NOTE_REQUESTED', 'AWAITING_RECEIPT'] as const)
        for (const role of ROLE_ORDER) {
          const input = {
            invoice: inv(status, status === 'on_hold' ? hr : null, 'manager'),
            exceptions: [exc('PRICE_VARIANCE', 'review')],
            actor: as(role),
          };
          const list = allowedDecisions(input);
          for (const action of [
            'approve',
            'hold',
            'reject',
            'request_credit_note',
            'release',
          ] as const) {
            const r = decide({ ...input, action, reason: 'x', expectedStatus: status });
            expect(list.includes(action)).toBe(r.ok);
          }
        }
  });
});
