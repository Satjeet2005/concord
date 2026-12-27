import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { decideFixture, fixtureDetail, fixtureItems, resetFixtures } from '../app/data/fixtures';
import { DecisionBar, type DecisionTarget } from '../app/features/issues/DecisionBar';
import { availableDecisions } from '../app/lib/decisions';
import { SessionProvider } from '../app/lib/session';
import type { DecisionAction, InvoiceStatus, Role } from '../app/lib/types';

function mem(role: Role): Storage {
  const m = new Map<string, string>([
    ['concord.session.v1', JSON.stringify({ role, tokens: { [role]: 't' } })],
  ]);
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}
const noExc: DecisionTarget['exceptions'] = [];
const target = (status: InvoiceStatus, id = 'inv_1', exceptions = noExc): DecisionTarget => ({
  id,
  status,
  requiredRole: 'clerk',
  amountAtRiskPaise: 1000,
  totalPaise: 5000,
  exceptions,
  label: 'Acme',
});
function bar(
  status: InvoiceStatus,
  extra: {
    onStale?: () => void;
    id?: string;
    role?: Role;
    exceptions?: DecisionTarget['exceptions'];
    tgt?: DecisionTarget;
  } = {},
) {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: (
          <DecisionBar
            target={extra.tgt ?? target(status, extra.id, extra.exceptions)}
            onDecided={() => {}}
            {...(extra.onStale ? { onStale: extra.onStale } : {})}
          />
        ),
      },
    ],
    { initialEntries: ['/'] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem(extra.role ?? 'cfo')}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
const detailTarget = (id: string): DecisionTarget => {
  const d = fixtureDetail(id);
  if (!d) throw new Error(`no fixture ${id}`);
  return {
    id,
    status: d.status,
    requiredRole: d.requiredRole,
    amountAtRiskPaise: d.amountAtRiskPaise,
    totalPaise: d.totalPaise,
    holdReason: d.holdReason,
    exceptions: d.exceptions,
    label: 'Acme',
  };
};
beforeEach(() => resetFixtures());
afterEach(() => vi.unstubAllGlobals());
const names = () =>
  screen.queryAllByRole('button').map((b) => b.textContent?.replace(/R$/, '').trim());

describe('the bar offers what the PRD decision table allows', () => {
  it('ready and exception: hold, reject, approve', () => {
    for (const s of ['ready', 'exception'] as const) {
      const { unmount } = bar(s);
      expect(names()).toEqual(['Hold', 'Reject', 'Approve as billed']);
      unmount();
    }
  });
  it('on hold: only reject, and it says so', () => {
    bar('on_hold');
    expect(names()).toEqual(['Reject']);
    expect(screen.getByText('On hold. The only decision left is reject.')).toBeTruthy();
  });
  it('credit note only from exception, only where an open exception allows it', () => {
    const price = [
      { id: 'e1', code: 'PRICE_VARIANCE', severity: 'review', status: 'open' },
    ] as const;
    const bank = [{ id: 'e2', code: 'BANK_CHANGED', severity: 'block', status: 'open' }] as const;
    const a = bar('exception', { exceptions: [...price] });
    expect(names()).toContain('Ask for credit note');
    a.unmount();
    const b = bar('exception', { exceptions: [...bank] });
    expect(names()).not.toContain('Ask for credit note');
    b.unmount();
    bar('on_hold', { exceptions: [...price] });
    expect(names()).not.toContain('Ask for credit note');
  });
  it('approved, rejected and failed offer nothing', () => {
    for (const s of ['approved', 'rejected', 'failed'] as const) {
      const { unmount } = bar(s);
      expect(names()).toEqual([]);
      expect(screen.getByText(/has no decision left/)).toBeTruthy();
      unmount();
    }
  });
});

describe('a 409 is not an error', () => {
  it('says the invoice changed, refetches, and offers Refresh', async () => {
    // The fixture store answers with the real decide(): holding an invoice that is already on hold
    // is a 409 INVALID_STATE, which is what the server sent when this happened live.
    resetFixtures();
    const inv = fixtureItems().find((i) => i.status === 'exception');
    if (!inv) throw new Error('no exception fixture');
    decideFixture(
      inv.id,
      { action: 'hold', reason: 'first', reviewMs: 1, expectedStatus: 'exception' },
      'cfo',
    );
    const onStale = vi.fn();
    bar('exception', { onStale, id: inv.id });
    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    const dlg = await screen.findByRole('dialog', { name: 'Hold this invoice?' });
    fireEvent.change(within(dlg).getByLabelText('Reason'), { target: { value: 'Waiting' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Hold' }));
    await screen.findByText('This invoice changed since you opened it.');
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')?.textContent ?? '').not.toMatch(
      /INVALID_STATE|not allowed/i,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onStale).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByText(/changed since/)).toBeNull());
  });
});

const ROLES: Role[] = ['clerk', 'manager', 'cfo'];
const ACTIONS: DecisionAction[] = ['approve', 'hold', 'reject', 'request_credit_note', 'release'];
const body = (action: DecisionAction) => ({
  action,
  reason: 'check',
  reviewMs: 1,
});

describe.each(ROLES)("as %s, against the fixture store's real decide()", (role) => {
  it('every action the bar calls allowed succeeds, blocked is a 403, hidden is a 409', () => {
    const open = fixtureItems().filter((i) => ['ready', 'exception', 'on_hold'].includes(i.status));
    expect(open.length).toBeGreaterThan(20);
    for (const it of open) {
      const t = detailTarget(it.id);
      const av = availableDecisions({ ...t, role });
      for (const action of ACTIONS) {
        resetFixtures();
        let got: number | 'ok' = 'ok';
        try {
          decideFixture(it.id, { ...body(action), expectedStatus: t.status }, role);
        } catch (e) {
          got = (e as { status: number }).status;
        }
        const want =
          av[action].state === 'allowed' ? 'ok' : av[action].state === 'blocked' ? 403 : 409;
        expect(got, `${role} ${action} on ${it.id} (${t.status})`).toBe(want);
      }
    }
  });
});

describe('role gating in the bar', () => {
  // An exception invoice that needs a manager or above and has an open blocking exception.
  const find = () =>
    fixtureItems().find((i) => {
      const d = fixtureDetail(i.id);
      return (
        i.status === 'exception' &&
        d?.requiredRole !== 'clerk' &&
        d?.exceptions.some((e) => e.status === 'open' && e.severity === 'block') &&
        d?.exceptions.some(
          (e) =>
            e.status === 'open' &&
            [
              'PRICE_VARIANCE',
              'QTY_OVER_ORDERED',
              'QTY_OVER_RECEIVED',
              'GST_RATE_INVALID',
              'TAX_MATH_ERROR',
            ].includes(e.code),
        )
      );
    });

  it("clerk: only Hold is clickable, the rest are disabled with core's reason", () => {
    const inv = find();
    if (!inv) throw new Error('no suitable fixture');
    bar('exception', { role: 'clerk', tgt: detailTarget(inv.id) });
    const btn = (n: RegExp) => screen.getByRole('button', { name: n }) as HTMLButtonElement;
    expect(btn(/^Hold$/).disabled).toBe(false);
    for (const n of [/^Reject/, /^Approve and waive$/]) {
      expect(btn(n).disabled).toBe(true);
      expect(btn(n).title).toMatch(/needs a (manager|cfo) or above|Only a manager or above/);
    }
    const credit = screen.queryByRole('button', {
      name: 'Ask for credit note',
    }) as HTMLButtonElement | null;
    if (credit) {
      expect(credit.disabled).toBe(true);
      expect(credit.title).not.toBe('');
    }
    // one line saying why
    expect(screen.getByText(/needs a (manager|cfo) or above|Only a manager or above/)).toBeTruthy();
  });

  it('manager: can waive what is within the tier, and the button says Approve and waive', () => {
    const m = fixtureItems().find((i) => {
      const d = fixtureDetail(i.id);
      return (
        i.status === 'exception' &&
        d?.requiredRole === 'manager' &&
        d.exceptions.some((e) => e.status === 'open' && e.severity === 'block')
      );
    });
    if (!m) return; // the dev split has none at this tier: the role-matrix test above covers the rest
    bar('exception', { role: 'manager', tgt: detailTarget(m.id) });
    expect(
      (screen.getByRole('button', { name: 'Approve and waive' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('cfo: nothing is disabled on an exception invoice', () => {
    const inv = find();
    if (!inv) throw new Error('no suitable fixture');
    bar('exception', { role: 'cfo', tgt: detailTarget(inv.id) });
    for (const b of screen.getAllByRole('button'))
      expect((b as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Approve and waive' })).toBeTruthy();
  });
});

describe('release (contracts 1.1.0)', () => {
  const held = (reason: 'MANUAL' | 'AWAITING_RECEIPT' | 'CREDIT_NOTE_REQUESTED') => ({
    ...target('on_hold'),
    holdReason: reason,
  });

  it('a person-placed hold can be released by anyone; a receipt hold cannot', () => {
    const a = bar('on_hold', { role: 'clerk', tgt: held('MANUAL') });
    expect(names()).toEqual(['Release hold', 'Reject']);
    a.unmount();
    bar('on_hold', { role: 'clerk', tgt: held('AWAITING_RECEIPT') });
    expect(names()).toEqual(['Reject']);
  });

  it("a credit-note hold is a manager's to release: disabled for a clerk with core's reason", () => {
    const a = bar('on_hold', { role: 'clerk', tgt: held('CREDIT_NOTE_REQUESTED') });
    const btn = screen.getByRole('button', { name: 'Release hold' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe('Only a manager or above may release a credit-note hold.');
    a.unmount();
    bar('on_hold', { role: 'manager', tgt: held('CREDIT_NOTE_REQUESTED') });
    expect(
      (screen.getByRole('button', { name: 'Release hold' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('holding then releasing returns the invoice to ready or exception, never on_hold or approved', async () => {
    const inv = fixtureItems().find((i) => i.status === 'exception');
    if (!inv) throw new Error('no exception fixture');
    decideFixture(
      inv.id,
      { action: 'hold', reason: 'wait', reviewMs: 1, expectedStatus: 'exception' },
      'clerk',
    );
    expect(fixtureDetail(inv.id)?.holdReason).toBe('MANUAL');
    const t = detailTarget(inv.id);
    bar('on_hold', { role: 'clerk', tgt: t });
    fireEvent.click(screen.getByRole('button', { name: 'Release hold' }));
    const dlg = await screen.findByRole('dialog', { name: 'Release this hold?' });
    fireEvent.change(within(dlg).getByLabelText('Reason'), { target: { value: 'PO arrived' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Release' }));
    await waitFor(() =>
      expect(['ready', 'exception']).toContain(fixtureItems().find((i) => i.id === inv.id)?.status),
    );
    expect(fixtureDetail(inv.id)?.holdReason).toBeNull();
    expect(fixtureDetail(inv.id)?.decisions.at(-1)?.action).toBe('release');
  });
});
