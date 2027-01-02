import { InvoiceStatus } from '@concord/contracts';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, FakeWS } from './fakeSocket';

/**
 * The BatchAgent starts about a second after the 202, so a socket opened at once can sync "idle, no
 * documents" while REST already says processing. Live must read that as "Preparing your sample
 * batch…", never as an empty batch, a finished one, or no batch. The socket frames are mocked; the
 * shapes are the contract's (`cf_agent_state` carrying a BatchState).
 */
const counts = { docs: 0, invoices: 0, ready: 0, exception: 0, on_hold: 0, approved: 0, failed: 0 };
const state = (status: string, docs: Record<string, unknown> = {}, n = Object.keys(docs).length) =>
  JSON.stringify({
    type: 'cf_agent_state',
    state: { batchId: 'bat_s', status, docs, counts: { ...counts, docs: n } },
  });
const IDLE = state('idle');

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

let calls: string[] = [];
/** REST as the backend has it right after the 202: the batch is processing. */
function rest(opts: { status?: string; source?: string; fail?: boolean } = {}) {
  calls = [];
  vi.stubGlobal('fetch', async (u: string) => {
    const path = new URL(u).pathname;
    calls.push(path);
    if (path === '/v1/batches/bat_s')
      return opts.fail
        ? new Response('{}', { status: 500 })
        : Response.json({
            id: 'bat_s',
            name: null,
            source: opts.source ?? 'sample',
            status: opts.status ?? 'processing',
            workflowId: null,
            createdAt: 1,
            completedAt: null,
            counts: {
              documents: 0,
              invoices: Object.fromEntries(InvoiceStatus.options.map((k) => [k, 0])),
            },
          });
    if (path === '/v1/batches/bat_s/invoices')
      return Response.json({ items: [], nextCursor: null });
    return new Response('{}', { status: 404 });
  });
}

async function load() {
  vi.resetModules();
  vi.stubEnv('VITE_USE_API', '1');
  FakeSocket.reset();
  sessionStorage.clear();
  const [batch, store, entry, live, session, toast] = await Promise.all([
    import('../app/lib/batch'),
    import('../app/lib/sampleStore'),
    import('../app/features/live/LiveEntry'),
    import('../app/features/live/LivePage'),
    import('../app/lib/session'),
    import('../app/components/ui/Toast'),
  ]);
  return { batch, store, entry, live, session, toast };
}
type Mods = Awaited<ReturnType<typeof load>>;

function mount(m: Mods) {
  const router = createMemoryRouter(
    [
      {
        path: '/live',
        element: (
          <m.entry.LiveEntry>
            <m.live.LivePage WebSocketImpl={FakeWS} />
          </m.entry.LiveEntry>
        ),
      },
    ],
    { initialEntries: ['/live'] },
  );
  render(
    <m.toast.ToastProvider>
      <m.session.SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={router} />
      </m.session.SessionProvider>
    </m.toast.ToastProvider>,
  );
  return router;
}

/** A sample batch this session started (token stored), opened on Live. */
async function sampleLive(opts: Parameters<typeof rest>[0] = {}, visitor = true) {
  rest(opts);
  const m = await load();
  m.batch.setCurrentBatchId('bat_s');
  if (visitor) m.batch.setVisitorToken('bat_s', 'vis_abc');
  mount(m);
  return m;
}
/** The socket opens and the agent syncs its first state; REST has been read by then. */
async function firstFrame(frame: string) {
  await waitFor(() => expect(calls).toContain('/v1/batches/bat_s'));
  await act(async () => {});
  await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
  await act(async () => {
    FakeSocket.last.open();
    FakeSocket.last.send(frame);
  });
}
const send = (frame: string) => act(async () => FakeSocket.last.send(frame));

/** None of the three wrong readings of "nothing yet". */
function notEmptyDoneOrAbsent() {
  expect(screen.queryByText(/0 of 0 documents read/)).toBeNull();
  expect(screen.queryByText('No documents in this batch yet.')).toBeNull();
  expect(screen.queryByText('0 documents')).toBeNull();
  expect(screen.queryByText('Batch complete')).toBeNull();
  expect(screen.queryByText('Batch failed')).toBeNull();
  expect(screen.queryByText('No batch is running')).toBeNull();
  // The counters of an empty agent are all zero: not shown as if they were results.
  expect(screen.queryByText('Exceptions')).toBeNull();
  expect(screen.queryByText('Approved')).toBeNull();
}

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  FakeSocket.reset();
});

describe('the first frame after the 202', () => {
  it('agent idle with no documents while REST says processing is "Preparing", not empty', async () => {
    await sampleLive();
    await firstFrame(IDLE);
    expect(
      await screen.findByRole('heading', { name: 'Preparing your sample batch…' }),
    ).toBeTruthy();
    notEmptyDoneOrAbsent();
    expect(screen.getByText('Waiting')).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(document.querySelectorAll('.animate-shimmer').length).toBeGreaterThan(0);
  });

  it('stays "Preparing" when the agent says processing but has no document yet', async () => {
    await sampleLive();
    await firstFrame(IDLE);
    await send(state('processing'));
    expect(screen.getByRole('heading', { name: 'Preparing your sample batch…' })).toBeTruthy();
    notEmptyDoneOrAbsent();
  });

  it('stays "Preparing" when REST could not be read (unknown is not finished)', async () => {
    await sampleLive({ fail: true });
    await firstFrame(IDLE);
    expect(screen.getByRole('heading', { name: 'Preparing your sample batch…' })).toBeTruthy();
    notEmptyDoneOrAbsent();
  });

  it('idle, processing, then the first document: the counts and the trace take over', async () => {
    await sampleLive();
    await firstFrame(IDLE);
    await send(state('processing'));
    expect(screen.getByRole('heading', { name: 'Preparing your sample batch…' })).toBeTruthy();

    await send(state('processing', { doc_po1: { kind: 'po', step: 'parse', status: 'running' } }));
    expect(screen.getByRole('heading', { name: '0 of 1 documents read' })).toBeTruthy();
    expect(screen.queryByText('Preparing your sample batch…')).toBeNull();
    expect(screen.getByText('Processing')).toBeTruthy();
    expect(screen.getByText('1 documents')).toBeTruthy();
    expect(screen.getByText('Exceptions')).toBeTruthy();

    await send(state('processing', { doc_po1: { kind: 'po', step: 'parse', status: 'done' } }));
    expect(screen.getByRole('heading', { name: '1 of 1 documents read' })).toBeTruthy();
  });

  it('a reconnect that syncs idle again before any document is still "Preparing"', async () => {
    await sampleLive();
    await firstFrame(IDLE);
    await act(async () => FakeSocket.last.drop());
    await send(IDLE);
    expect(screen.getByRole('heading', { name: 'Preparing your sample batch…' })).toBeTruthy();
    notEmptyDoneOrAbsent();
  });
});

describe('what ends the wait without a document', () => {
  it('REST saying the batch is done (an old batch, its agent long idle) is not "Preparing"', async () => {
    await sampleLive({ status: 'done' });
    await firstFrame(IDLE);
    await waitFor(() => expect(screen.queryByText('Preparing your sample batch…')).toBeNull());
    expect(screen.getByRole('heading', { name: '0 of 0 documents read' })).toBeTruthy();
  });

  it('the agent itself saying done or failed is believed', async () => {
    await sampleLive();
    await firstFrame(state('done'));
    expect(screen.queryByText('Preparing your sample batch…')).toBeNull();
    expect(screen.getByText('Batch complete')).toBeTruthy();
    await send(state('failed'));
    expect(screen.getByText('Batch failed')).toBeTruthy();
  });
});

describe('not a sample batch', () => {
  it('an upload batch before its first document says "Preparing your batch…"', async () => {
    await sampleLive({ source: 'upload' }, false);
    await firstFrame(IDLE);
    expect(await screen.findByRole('heading', { name: 'Preparing your batch…' })).toBeTruthy();
    notEmptyDoneOrAbsent();
  });
});

describe('from the click to the first frames', () => {
  it('Run the sample batch, the 202, an idle frame, then documents: never empty, done or absent', async () => {
    rest();
    const m = await load();
    // What the click does: start the request in the store; Live is where it lands.
    void m.store.startSample(async () => ({ batchId: 'bat_s', visitorToken: 'vis_abc' }));
    const router = mount(m);
    await waitFor(() => expect(router.state.location.search).toBe('?batch=bat_s'));
    await firstFrame(IDLE);
    expect(screen.getByRole('heading', { name: 'Preparing your sample batch…' })).toBeTruthy();
    notEmptyDoneOrAbsent();

    // About a second later the agent starts.
    await send(state('processing'));
    expect(screen.getByRole('heading', { name: 'Preparing your sample batch…' })).toBeTruthy();
    await send(
      state('processing', {
        doc_po1: { kind: 'po', step: 'parse', status: 'done' },
        doc_inv1: { kind: 'invoice', step: 'extract', status: 'running' },
      }),
    );
    expect(screen.getByRole('heading', { name: '1 of 2 documents read' })).toBeTruthy();
    expect(screen.queryByText('Preparing your sample batch…')).toBeNull();
  });
});
