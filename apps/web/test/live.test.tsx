import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { LivePage } from '../app/features/live/LivePage';
import { feedFrom, stagesFor } from '../app/features/live/model';
import { SourceLabel } from '../app/features/live/SourceLabel';
import { SessionProvider } from '../app/lib/session';
import type { ConcordEvent } from '../app/lib/types';
import { axeViolations } from './axe';
import { FakeSocket, FakeWS } from './fakeSocket';

const counts = { docs: 2, invoices: 1, ready: 0, exception: 1, on_hold: 0, approved: 0, failed: 0 };
const state = (docs: Record<string, unknown>, status = 'processing') =>
  JSON.stringify({
    type: 'cf_agent_state',
    state: { batchId: 'bat_fixture', status, docs, counts },
  });
const ev = (e: Record<string, unknown>) => JSON.stringify({ v: 1, ...e });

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
function renderLive() {
  const router = createMemoryRouter(
    [
      {
        path: '/live',
        element: (
          <main>
            <LivePage WebSocketImpl={FakeWS} />
          </main>
        ),
      },
    ],
    { initialEntries: ['/live'] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}

beforeEach(() => FakeSocket.reset());
afterEach(() => FakeSocket.reset());

describe('Live model', () => {
  const steps: ConcordEvent[] = [
    { v: 1, type: 'step', docId: 'd1', step: 'parse', status: 'done', ms: 12 } as ConcordEvent,
  ];
  it('takes stage state and time from step events', () => {
    const parse = stagesFor('d1', undefined, steps).find((s) => s.state === 'done');
    expect(parse?.ms).toBe(12);
  });
  it('flags status events after batch.done', () => {
    const evs = [
      { v: 1, type: 'invoice.status', invoiceId: 'i1', status: 'exception', amountAtRiskPaise: 5 },
      { v: 1, type: 'batch.done', counts },
      { v: 1, type: 'invoice.status', invoiceId: 'i1', status: 'approved', amountAtRiskPaise: 0 },
    ] as ConcordEvent[];
    const feed = feedFrom(evs);
    expect(feed.map((f) => [f.status, f.afterRun])).toEqual([
      ['approved', true],
      ['exception', false],
    ]);
  });
});

describe('Live page', () => {
  it('connects with the protocol and token, shows progress and a decision from another reviewer', async () => {
    renderLive();
    const s = FakeSocket.last;
    expect(s.protocols).toEqual(['concord.v1', 'bearer.t']);
    act(() => s.open());
    act(() =>
      s.send(
        state({
          d1: { kind: 'invoice', invoiceId: 'inv_x', step: 'parse', status: 'running' },
          d2: { kind: 'po', step: 'done', status: 'done' },
        }),
      ),
    );
    await screen.findByText('1 of 2 documents read');
    act(() =>
      s.send(
        ev({
          type: 'invoice.status',
          invoiceId: 'inv_x',
          status: 'exception',
          amountAtRiskPaise: 100,
        }),
      ),
    );
    act(() => s.send(ev({ type: 'batch.done', counts })));
    act(() =>
      s.send(
        ev({
          type: 'invoice.status',
          invoiceId: 'inv_x',
          status: 'approved',
          amountAtRiskPaise: 0,
        }),
      ),
    );
    expect(await screen.findByText('after the run')).toBeTruthy();
    expect(await axeViolations(document.body)).toEqual([]);
  });

  it('shows the quota banner when a document failed on the provider quota', async () => {
    renderLive();
    act(() => FakeSocket.last.open());
    act(() =>
      FakeSocket.last.send(
        state({
          d1: { kind: 'invoice', step: 'extract', status: 'failed', error: 'PROVIDER_QUOTA' },
        }),
      ),
    );
    await screen.findByText(/Model quota used up/);
  });

  it('shows the reconnect banner when the socket drops', async () => {
    renderLive();
    act(() => FakeSocket.last.open());
    act(() => FakeSocket.last.drop());
    await screen.findByText(/reconnect/i);
  });
});

describe('source label', () => {
  it('says sample batch for a sample batch and live model for an upload', () => {
    const { rerender } = render(<SourceLabel source="sample" />);
    expect(screen.getByText('Sample batch · recorded model responses')).toBeTruthy();
    rerender(<SourceLabel source="upload" />);
    expect(screen.getByText('Live model')).toBeTruthy();
    rerender(<SourceLabel source={null} />);
    expect(screen.queryByText(/model/)).toBeNull();
  });
  it('the Live screen shows it (the fixture batch is a sample)', async () => {
    renderLive();
    expect(await screen.findByText('Sample batch · recorded model responses')).toBeTruthy();
  });
});
