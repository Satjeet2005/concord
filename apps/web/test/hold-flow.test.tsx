import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider, useRouteError } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { RouteError } from '../app/components/shell/RouteError';
import { ToastProvider } from '../app/components/ui/Toast';
import { fixtureItems, resetFixtures } from '../app/data/fixtures';
import { factValue } from '../app/features/issues/facts';
import { IssuesPage } from '../app/features/issues/IssuesPage';
import { LivePage } from '../app/features/live/LivePage';
import { SessionProvider } from '../app/lib/session';
import { FakeSocket, FakeWS } from './fakeSocket';

function mem(): Storage {
  const m = new Map<string, string>([
    ['concord.session.v1', JSON.stringify({ role: 'clerk', tokens: { clerk: 't' } })],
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
const wrap = (routes: Parameters<typeof createMemoryRouter>[0], at: string) =>
  render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={createMemoryRouter(routes, { initialEntries: [at] })} />
      </SessionProvider>
    </ToastProvider>,
  );

beforeEach(() => {
  resetFixtures();
  FakeSocket.reset();
});

const needs = () =>
  fixtureItems()
    .filter((i) => ['exception', 'failed', 'on_hold'].includes(i.status))
    .sort((a, b) => b.amountAtRiskPaise - a.amountAtRiskPaise);

describe('hold, then the status event', () => {
  it('Issues keeps rendering after a hold and shows the invoice as On hold', async () => {
    wrap([{ path: '/issues', element: <IssuesPage /> }], '/issues');
    const rail = await screen.findByRole('navigation', { name: 'Invoices with issues' });
    await screen.findByRole('region', { name: 'Decision' });
    await screen.findAllByRole('article');
    const top = needs()[0];
    fireEvent.click(screen.getByRole('radio', { name: /^Hold/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    const dlg = await screen.findByRole('dialog', { name: 'Hold this invoice?' });
    fireEvent.change(within(dlg).getByLabelText('Reason'), { target: { value: 'Waiting for PO' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Hold' }));
    await waitFor(() =>
      expect(fixtureItems().find((i) => i.id === top?.id)?.status).toBe('on_hold'),
    );
    // The page moved on to the next invoice and is still rendered.
    await screen.findByRole('region', { name: 'Decision' });
    expect(screen.getAllByRole('article').length).toBeGreaterThan(0);
    await waitFor(() => expect(within(rail).getAllByText(/On hold ·/)).toHaveLength(1));
    // Opening the held invoice shows its On hold pill and its exceptions.
    const held = within(rail)
      .getAllByRole('button')
      .find((b) => /On hold/.test(b.textContent ?? ''));
    fireEvent.click(held as HTMLElement);
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Selected invoice' }).textContent).toMatch(
        /On hold/,
      ),
    );
    expect(screen.getAllByRole('article').length).toBeGreaterThan(0);
  });

  it('Live renders an invoice.status on_hold event, with the document row unchanged', async () => {
    wrap(
      [
        {
          path: '/live',
          element: <LivePage WebSocketImpl={FakeWS} />,
        },
      ],
      '/live',
    );
    const s = FakeSocket.last;
    const inv = needs()[0];
    act(() => s.open());
    act(() =>
      s.send(
        JSON.stringify({
          type: 'cf_agent_state',
          state: {
            batchId: 'bat_fixture',
            status: 'done',
            docs: { d1: { kind: 'invoice', invoiceId: inv?.id, step: 'done', status: 'done' } },
            counts: {
              docs: 1,
              invoices: 1,
              ready: 0,
              exception: 0,
              on_hold: 1,
              approved: 0,
              failed: 0,
            },
          },
        }),
      ),
    );
    act(() =>
      s.send(
        JSON.stringify({
          v: 1,
          type: 'invoice.status',
          invoiceId: inv?.id,
          status: 'on_hold',
          amountAtRiskPaise: inv?.amountAtRiskPaise ?? 0,
        }),
      ),
    );
    await screen.findByText(/is now on hold/);
    expect(screen.getAllByText(/On hold/).length).toBeGreaterThan(0);
    // The trace row names the file, not "Invoice / Invoice".
    await screen.findByText(inv?.filename ?? '');
  });
});

describe('facts of any shape', () => {
  it('never returns an object', () => {
    expect(factValue('validRatesBp', [500, 1200] as unknown)).toBe('5%, 12%');
    expect(factValue('x', null)).toBe('');
    expect(factValue('x', { a: 1 })).toBe('{"a":1}');
    expect(factValue('flag', true)).toBe('true');
  });
});

function Boom(): never {
  throw new Error('kaput');
}
function Fallback() {
  return <RouteError error={useRouteError()} />;
}

describe('route error boundary', () => {
  it('shows a message, Retry and a link to the queue inside the shell', async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      wrap(
        [
          {
            path: '/',
            element: (
              <main>
                <Outlet />
              </main>
            ),
            children: [
              { path: 'boom', element: <Boom />, errorElement: <Fallback /> },
              { path: 'queue', element: <p>queue</p> },
            ],
          },
        ],
        '/boom',
      );
      const alert = await screen.findByRole('alert');
      expect(within(alert).getByText('This screen hit a problem')).toBeTruthy();
      expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy();
      expect(within(alert).getByRole('link', { name: 'Back to queue' }).getAttribute('href')).toBe(
        '/queue',
      );
      expect(within(alert).getByText('kaput')).toBeTruthy();
    } finally {
      console.error = quiet;
    }
  });
});
