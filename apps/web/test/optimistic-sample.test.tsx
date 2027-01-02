import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, FakeWS } from './fakeSocket';

/**
 * "Run the sample batch" navigates to /live in the same tick and starts the POST in a store that
 * outlives the clicked page. Fixtures off (VITE_USE_API); modules load fresh per test, which is also
 * how a page reload is simulated (a reload loses the in-memory store, not sessionStorage).
 */
function mem(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

type Reply = () => Response | Promise<Response>;
let posts = 0;
let release: ((r: Response) => void) | null = null;
/** Every POST to the sample endpoint waits until the test releases it. */
function holdSample() {
  posts = 0;
  vi.stubGlobal('fetch', (u: string) => {
    if (new URL(u).pathname === '/v1/batches/sample') {
      posts++;
      return new Promise<Response>((res) => {
        release = res;
      });
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  });
}
function answer(reply: Reply) {
  vi.stubGlobal('fetch', async (u: string) => {
    if (new URL(u).pathname === '/v1/batches/sample') {
      posts++;
      return reply();
    }
    return new Response('{}', { status: 404 });
  });
}
const ok = () => Response.json({ batchId: 'bat_s', visitorToken: 'vis_abc' }, { status: 202 });
const refused = () =>
  Response.json(
    { code: 'RATE_LIMITED', title: 'x', status: 429, detail: 'The daily sample cap is reached.' },
    { status: 429, headers: { 'content-type': 'application/problem+json' } },
  );

async function load() {
  vi.resetModules();
  vi.stubEnv('VITE_USE_API', '1');
  FakeSocket.reset();
  const [session, toast, sample, entry, live, gate, shell, store, batch] = await Promise.all([
    import('../app/lib/session'),
    import('../app/components/ui/Toast'),
    import('../app/features/drop/useSampleBatch'),
    import('../app/features/live/LiveEntry'),
    import('../app/features/live/LivePage'),
    import('../app/features/batch/ForeignBatch'),
    import('../app/components/shell/AppShell'),
    import('../app/lib/sampleStore'),
    import('../app/lib/batch'),
  ]);
  return { session, toast, sample, entry, live, gate, shell, store, batch };
}
type Mods = Awaited<ReturnType<typeof load>>;

function Start({ m, twice = false }: { m: Mods; twice?: boolean }) {
  const { sample, sampling } = m.sample.useSampleBatch();
  return (
    <button
      type="button"
      onClick={() => {
        sample();
        if (twice) sample();
      }}
    >
      {sampling ? 'Starting…' : 'Run the sample batch'}
    </button>
  );
}

function mount(m: Mods, start: React.ReactElement, path = '/') {
  const router = createMemoryRouter(
    [
      { path: '/', element: <main>{start}</main> },
      { path: '/queue', element: <h1>queue page</h1> },
      {
        path: '/live',
        element: (
          <m.entry.LiveEntry>
            <m.gate.BatchGate>
              <m.live.LivePage WebSocketImpl={FakeWS} />
            </m.gate.BatchGate>
          </m.entry.LiveEntry>
        ),
      },
    ],
    { initialEntries: [path] },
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
const where = (r: ReturnType<typeof mount>) => r.state.location.pathname + r.state.location.search;

beforeEach(() => {
  sessionStorage.clear();
  release = null;
  posts = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  FakeSocket.reset();
});

describe('click to Live, pending, then the batch', () => {
  it('goes to /live at once, shows the honest pending state, then replaces the URL and connects', async () => {
    holdSample();
    const m = await load();
    const router = mount(m, <Start m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));

    // Same tick: already on Live, request sent once, no batch yet.
    expect(where(router)).toBe('/live');
    expect(posts).toBe(1);
    expect(screen.getByRole('heading', { name: 'Setting up your sample batch…' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Invoices: none yet' })).toBeTruthy();
    expect(FakeSocket.all).toHaveLength(0);
    expect(m.batch.getCurrentBatchId()).toBeNull();

    await act(async () => release?.(ok()));
    await waitFor(() => expect(where(router)).toBe('/live?batch=bat_s'));
    expect(m.batch.getVisitorToken('bat_s')).toBe('vis_abc');
    expect(m.batch.getCurrentBatchId()).toBe('bat_s');
    // Real events take over: "Preparing…" until the first one, and the socket is open for this batch.
    expect(
      await screen.findByRole('heading', { name: 'Preparing your sample batch…' }),
    ).toBeTruthy();
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    expect(FakeSocket.last.url).toContain('/agents/batch-agent/bat_s');
    expect(FakeSocket.last.protocols).toContain('bearer.vis_abc');
    expect(screen.queryByText('Setting up your sample batch…')).toBeNull();
  });

  it('Back from the batch goes to the page that was clicked, not to the pending state', async () => {
    holdSample();
    const m = await load();
    const router = mount(m, <Start m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    await act(async () => release?.(ok()));
    await waitFor(() => expect(where(router)).toBe('/live?batch=bat_s'));
    await act(async () => {
      await router.navigate(-1);
    });
    expect(where(router)).toBe('/');
    expect(screen.getByRole('button', { name: 'Run the sample batch' })).toBeTruthy();
  });

  it('the pending view draws no progress: empty outline, every stage idle, nothing running', async () => {
    holdSample();
    const m = await load();
    mount(m, <Start m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    const main = screen
      .getByRole('heading', { name: 'Setting up your sample batch…' })
      .closest('[aria-busy="true"]') as HTMLElement;
    expect(main).not.toBeNull();
    expect(main.querySelector('.bg-proven-block, .animate-pulse-dot, .bg-variance-bar')).toBeNull();
    expect(within(main).queryByText(/\d+ of \d+/)).toBeNull();
    for (const stage of ['Parse', 'Extract', 'Match'])
      expect(within(main).getAllByText(new RegExp(stage, 'i')).length).toBeGreaterThan(0);
    // Reduced motion: the placeholders carry motion-reduce:animate-none (and the global rule stops the rest).
    for (const sk of main.querySelectorAll('.bg-shimmer')) {
      expect(sk.className).toContain('motion-reduce:animate-none');
    }
  });

  it('a result that arrives after the clicked page is gone is not lost', async () => {
    holdSample();
    const m = await load();
    const router = mount(m, <Start m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    await act(async () => {
      await router.navigate('/queue');
    });
    await act(async () => release?.(ok()));
    expect(m.batch.getCurrentBatchId()).toBe('bat_s');
    expect(m.batch.getVisitorToken('bat_s')).toBe('vis_abc');
    await act(async () => {
      await router.navigate('/live');
    });
    await waitFor(() => expect(where(router)).toBe('/live?batch=bat_s'));
    expect(screen.queryByText('Setting up your sample batch…')).toBeNull();
  });
});

describe('failure while pending', () => {
  async function failWith(reply: Reply) {
    answer(reply);
    const m = await load();
    const router = mount(m, <Start m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    return { m, router };
  }

  it('429: the server message, with Try again and Back to home', async () => {
    const { router } = await failWith(refused);
    await screen.findByText('The daily sample cap is reached.');
    expect(screen.getByRole('heading', { name: "Couldn't start the sample batch" })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to home' })).toBeTruthy();
    expect(screen.queryByText('Setting up your sample batch…')).toBeNull();
    expect(where(router)).toBe('/live');
  });

  it('a network error: the plain fallback, not an endless "Setting up"', async () => {
    await failWith(() => Promise.reject(new TypeError('Failed to fetch')));
    await screen.findByRole('heading', { name: "Couldn't start the sample batch" });
    expect(screen.getByText(/Check your connection/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('Setting up your sample batch…')).toBeNull();
  });

  it('a 5xx: the fallback and both actions', async () => {
    await failWith(() => new Response('boom', { status: 502 }));
    await screen.findByRole('heading', { name: "Couldn't start the sample batch" });
    expect(screen.getByRole('button', { name: 'Back to home' })).toBeTruthy();
  });

  it('Try again sends a new request and, when it works, opens the batch', async () => {
    let n = 0;
    answer(() => (++n === 1 ? refused() : ok()));
    const m = await load();
    const router = mount(m, <Start m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    await screen.findByRole('button', { name: 'Try again' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(where(router)).toBe('/live?batch=bat_s'));
    expect(posts).toBe(2);
    // The retry replaced /live; it did not stack another entry.
    await act(async () => {
      await router.navigate(-1);
    });
    expect(where(router)).toBe('/');
  });

  it('Back to home leaves Live and forgets the failure', async () => {
    const { router, m } = await failWith(refused);
    fireEvent.click(await screen.findByRole('button', { name: 'Back to home' }));
    expect(where(router)).toBe('/');
    expect(m.store.getSampleState().status).toBe('idle');
  });
});

describe('double click and reload', () => {
  it('a second click while pending sends no second request and adds no history entry', async () => {
    holdSample();
    const m = await load();
    const router = mount(m, <Start m={m} twice />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    expect(posts).toBe(1);
    await act(async () => release?.(ok()));
    await waitFor(() => expect(where(router)).toBe('/live?batch=bat_s'));
    expect(posts).toBe(1);
    await act(async () => {
      await router.navigate(-1);
    });
    expect(where(router)).toBe('/');
  });

  it('the store dedupes: starting while a request is pending runs nothing new', async () => {
    holdSample();
    const m = await load();
    mount(m, <Start m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    expect(m.store.getSampleState().status).toBe('pending');
    let ran = 0;
    void m.store.startSample(async () => {
      ran++;
      return { batchId: 'x', visitorToken: 'y' };
    });
    await act(async () => {});
    expect(ran).toBe(0);
    expect(posts).toBe(1);
  });

  it('a reload during the wait shows the normal no-batch state and starts nothing', async () => {
    holdSample();
    const first = await load();
    mount(first, <Start m={first} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    expect(posts).toBe(1);

    // Reload: a fresh page has no in-memory request and the URL has no batch.
    cleanup();
    const reloaded = await load();
    const before = posts;
    mount(reloaded, <Start m={reloaded} />, '/live');
    expect(await screen.findByRole('button', { name: 'Run the sample batch' })).toBeTruthy();
    expect(screen.getByText('No batch is running')).toBeTruthy();
    expect(screen.queryByText('Setting up your sample batch…')).toBeNull();
    await act(async () => {});
    expect(posts).toBe(before);
  });
});

/** Live inside the real shell: the header's own "Run the sample batch" pill is part of the page. */
function mountShell(m: Mods, { admin = false, path = '/live' } = {}) {
  const storage = mem();
  if (admin) storage.setItem('concord.admin', '1');
  const router = createMemoryRouter(
    [
      {
        element: <m.shell.AppShell />,
        children: [
          { path: '/queue', element: <h1>queue page</h1> },
          {
            path: '/live',
            element: (
              <m.entry.LiveEntry>
                <m.gate.BatchGate>
                  <m.live.LivePage WebSocketImpl={FakeWS} />
                </m.gate.BatchGate>
              </m.entry.LiveEntry>
            ),
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <m.toast.ToastProvider>
      <m.session.SessionProvider baseUrl="http://api.test" storage={storage}>
        <RouterProvider router={router} />
      </m.session.SessionProvider>
    </m.toast.ToastProvider>,
  );
  return router;
}
const sampleButtons = () => screen.queryAllByRole('button', { name: /sample batch/i });
const inPage = (b: HTMLElement) => b.closest('#main') !== null;

describe("the header pill on Live's no-batch state", () => {
  it('is hidden: the in-page button is the only "Run the sample batch"', async () => {
    const m = await load();
    mountShell(m);
    await screen.findByText('No batch is running');
    const buttons = sampleButtons();
    expect(buttons).toHaveLength(1);
    expect(inPage(buttons[0] as HTMLElement)).toBe(true);
  });

  it('stays hidden while the request is pending, so it does not pop in on click', async () => {
    holdSample();
    const m = await load();
    mountShell(m);
    fireEvent.click(await screen.findByRole('button', { name: 'Run the sample batch' }));
    await screen.findByRole('heading', { name: 'Setting up your sample batch…' });
    expect(posts).toBe(1);
    expect(sampleButtons()).toHaveLength(0);
  });

  it('stays hidden on the failure view, whose own "Try again" is the way forward', async () => {
    answer(refused);
    const m = await load();
    mountShell(m);
    fireEvent.click(await screen.findByRole('button', { name: 'Run the sample batch' }));
    await screen.findByRole('button', { name: 'Try again' });
    expect(sampleButtons()).toHaveLength(0);
  });

  it('comes back once Live has a batch, and is still on the other screens', async () => {
    holdSample();
    const m = await load();
    const router = mountShell(m);
    fireEvent.click(await screen.findByRole('button', { name: 'Run the sample batch' }));
    await act(async () => release?.(ok()));
    await waitFor(() => expect(where(router)).toBe('/live?batch=bat_s'));
    const pill = await screen.findByRole('button', { name: 'Run the sample batch' });
    expect(inPage(pill)).toBe(false);
    await act(async () => {
      await router.navigate('/queue');
    });
    expect(screen.getByRole('button', { name: 'Run the sample batch' })).toBeTruthy();
  });

  it("an admin keeps the header's Upload link on Live", async () => {
    const m = await load();
    mountShell(m, { admin: true });
    await screen.findByText('No batch is running');
    expect(screen.getByRole('link', { name: 'Upload invoices' }).getAttribute('href')).toBe(
      '/drop',
    );
    expect(sampleButtons()).toHaveLength(1);
  });
});

describe('a link that names a batch', () => {
  it('/live?batch=<id> without its token is the "belongs to another session" page', async () => {
    const m = await load();
    mount(m, <Start m={m} />, '/live?batch=bat_shared');
    await screen.findByRole('heading', { name: 'This sample batch belongs to another session' });
    expect(m.batch.getCurrentBatchId()).toBe('bat_shared');
  });
});
