import { fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { resetFixtures } from '../app/data/fixtures';
import { DecisionCards, type DecisionTarget } from '../app/features/issues/DecisionBar';
import { SessionProvider } from '../app/lib/session';
import type { InvoiceStatus, Role } from '../app/lib/types';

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

const price = { id: 'e1', code: 'PRICE_VARIANCE', severity: 'review', status: 'open' } as const;
const bank = { id: 'e2', code: 'BANK_CHANGED', severity: 'block', status: 'open' } as const;
const target = (over: Partial<DecisionTarget> = {}): DecisionTarget => ({
  id: 'inv_1',
  status: 'exception',
  requiredRole: 'clerk',
  amountAtRiskPaise: 4_022_520,
  totalPaise: 24_325_346,
  exceptions: [price],
  label: 'Acme',
  ...over,
});

function cards(t: DecisionTarget, role: Role = 'cfo') {
  const router = createMemoryRouter(
    [{ path: '/', element: <DecisionCards target={t} onDecided={() => {}} /> }],
    { initialEntries: ['/'] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem(role)}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
const radios = () => screen.queryAllByRole('radio') as HTMLInputElement[];
const nameOf = (r: HTMLElement) => r.closest('label')?.textContent ?? '';
beforeEach(() => resetFixtures());

describe('consequence cards (G5)', () => {
  it('one card per action core allows, with a consequence line in real figures', () => {
    cards(target());
    const text = radios().map(nameOf);
    expect(text).toHaveLength(4);
    expect(text.find((t) => t.startsWith('Request credit note'))).toContain('Recovers ₹40,225.20');
    expect(text.find((t) => t.startsWith('Approve as billed'))).toContain(
      'Pays ₹2,43,253.46 as billed',
    );
    expect(text.find((t) => t.includes('Reject'))).toContain('removes ₹40,225.20 at risk');
    expect(text.find((t) => t.startsWith('Hold'))).toContain('₹2,43,253.46 waits');
  });

  it('offers a credit note only where an open exception allows it, and nothing from a done status', () => {
    cards(target({ exceptions: [bank] }));
    expect(radios().map(nameOf).join()).not.toContain('credit note');
  });
  it.each(['approved', 'rejected', 'failed'] as InvoiceStatus[])('%s offers no card', (status) => {
    cards(target({ status }));
    expect(radios()).toHaveLength(0);
  });

  it("a blocked action is shown disabled with core's reason, and Hold stays open to a clerk", () => {
    cards(target({ requiredRole: 'cfo', exceptions: [bank] }), 'clerk');
    const approve = radios().find((r) => nameOf(r).includes('Approve'));
    expect(approve?.disabled).toBe(true);
    expect(nameOf(approve as HTMLElement)).toMatch(/needs a cfo or above|not available|role/i);
    expect(radios().find((r) => nameOf(r).startsWith('Hold'))?.disabled).toBe(false);
  });

  it('the Concord suggests pill appears only on the suggested card, and not at all without one', () => {
    const { unmount } = cards(target({ suggestedAction: 'request_credit_note' }));
    const pills = screen.getAllByText('Concord suggests');
    expect(pills).toHaveLength(1);
    expect(pills[0]?.closest('label')?.textContent).toContain('Request credit note');
    unmount();
    cards(target());
    expect(screen.queryByText('Concord suggests')).toBeNull();
  });

  it('pick a card, then Confirm opens the reason dialog; Confirm is off until a card is picked', async () => {
    cards(target());
    const confirm = screen.getByRole('button', { name: 'Confirm' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(radios().find((r) => nameOf(r).startsWith('Hold')) as HTMLElement);
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    const dlg = await screen.findByRole('dialog', { name: 'Hold this invoice?' });
    expect(within(dlg).getByLabelText('Reason')).toBeTruthy();
  });
});
