import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { decideFixture, fixtureItems, resetFixtures } from '../app/data/fixtures';
import { DecisionBar, type DecisionTarget } from '../app/features/issues/DecisionBar';
import { SessionProvider } from '../app/lib/session';
import type { InvoiceStatus } from '../app/lib/types';

function mem(): Storage {
  const m = new Map<string, string>([
    ['concord.session.v1', JSON.stringify({ role: 'cfo', tokens: { cfo: 't' } })],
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
const target = (status: InvoiceStatus, id = 'inv_1'): DecisionTarget => ({
  id,
  status,
  requiredRole: 'clerk',
  amountAtRiskPaise: 1000,
  label: 'Acme',
});
function bar(
  status: InvoiceStatus,
  extra: { onStale?: () => void; wantsCredit?: boolean; id?: string } = {},
) {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: (
          <DecisionBar
            target={target(status, extra.id)}
            wantsCredit={extra.wantsCredit ?? false}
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
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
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
  it('credit note only from exception', () => {
    const { unmount } = bar('exception', { wantsCredit: true });
    expect(names()).toContain('Ask for credit note');
    unmount();
    bar('on_hold', { wantsCredit: true });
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
