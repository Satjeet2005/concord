import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../app/components/shell/AppShell';
import { ToastProvider } from '../app/components/ui/Toast';
import { LandingPage } from '../app/features/landing/LandingPage';
import { SessionProvider } from '../app/lib/session';
import { FakeSocket, FakeWS } from './fakeSocket';

/** The sample button: instant feedback, flat ink style, the server's message on a refusal. */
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
function mount(el: React.ReactElement, extra: React.ReactElement[] = []) {
  const router = createMemoryRouter(
    [
      { path: '/', element: el },
      { path: '/queue', element: el },
      ...extra.map((e, i) => ({ path: `/x${i}`, element: e })),
      { path: '/live', element: <h1>live page</h1> },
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

let release: (r: Response) => void;
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise<Response>((res) => {
        release = res;
      }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const ok = () => Response.json({ batchId: 'bat_s', visitorToken: 'vis_abc' }, { status: 202 });
const refused = () =>
  Response.json(
    { code: 'RATE_LIMITED', title: 'x', status: 429, detail: 'The daily sample cap is reached.' },
    { status: 429, headers: { 'content-type': 'application/problem+json' } },
  );

describe('landing CTA', () => {
  it('has the specified flat ink style and a Play icon on the left', () => {
    mount(<LandingPage />);
    const b = screen.getByRole('button', { name: 'Run the sample batch' });
    for (const c of ['h-12', 'px-6', 'text-[15px]', 'font-medium', 'rounded-[12px]', 'bg-ink'])
      expect(b.className).toContain(c);
    expect(b.className).toContain('hover:bg-ink-raised');
    expect(b.className).toContain('hover:shadow-ink-button');
    expect(b.className).toContain('active:translate-y-px');
    expect(b.className).toContain('focus-visible:outline-action-cta');
    expect(b.className).toContain('focus-visible:outline-offset-2');
    expect(b.firstElementChild?.getAttribute('class')).toContain('lucide-play');
    expect(b.querySelector('.lucide-arrow-right')).toBeNull();
  });

  it('click: at once disabled with a spinner and "Starting…", page stays; then goes to Live', async () => {
    mount(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    // No awaiting the network: the state is set synchronously by the click.
    const b = screen.getByRole('button', { name: 'Starting…' }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.firstElementChild?.getAttribute('class')).toMatch(/animate-spin/);
    expect(screen.getByText('Three-way matching for Indian accounts payable.')).toBeTruthy();
    await act(async () => release(ok()));
    await screen.findByRole('heading', { name: 'live page' });
    expect(sessionStorage.getItem('concord.batchId')).toBe('bat_s');
  });

  it('a refusal: the button is normal again and the server message sits below it in ink-body', async () => {
    mount(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    await act(async () => release(refused()));
    const b = (await screen.findByRole('button', {
      name: 'Run the sample batch',
    })) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    expect(b.querySelector('.animate-spin')).toBeNull();
    const msg = screen.getByRole('alert');
    expect(msg.textContent).toBe('The daily sample cap is reached.');
    expect(msg.className).toContain('text-ink-body');
    expect(b.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('visitor header pill', () => {
  it('shows the spinner and "Starting…" at once and is disabled', async () => {
    mount(<AppShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    const b = screen.getByRole('button', { name: 'Starting…' }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.querySelector('.animate-spin')).not.toBeNull();
    await act(async () => release(ok()));
    await screen.findByRole('heading', { name: 'live page' });
  });
});

describe('Live before the first event', () => {
  async function live(visitor: boolean) {
    vi.resetModules();
    vi.stubEnv('VITE_USE_API', '1');
    FakeSocket.reset();
    sessionStorage.clear();
    const batch = await import('../app/lib/batch');
    batch.setCurrentBatchId('bat_s');
    if (visitor) batch.setVisitorToken('bat_s', 'vis_abc');
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    const { LivePage } = await import('../app/features/live/LivePage');
    const { SessionProvider: SP } = await import('../app/lib/session');
    const { ToastProvider: TP } = await import('../app/components/ui/Toast');
    const router = createMemoryRouter([
      { path: '/', element: <LivePage WebSocketImpl={FakeWS} /> },
    ]);
    render(
      <TP>
        <SP baseUrl="http://api.test" storage={mem()}>
          <RouterProvider router={router} />
        </SP>
      </TP>,
    );
  }
  afterEach(() => vi.unstubAllEnvs());

  it('a sample batch shows "Preparing your sample batch…" and a skeleton, not "Connecting…"', async () => {
    await live(true);
    expect(
      await screen.findByRole('heading', { name: 'Preparing your sample batch…' }),
    ).toBeTruthy();
    expect(screen.queryByText('Connecting…')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('a batch with no visitor token keeps "Connecting…"', async () => {
    await live(false);
    expect(await screen.findByRole('heading', { name: 'Connecting…' })).toBeTruthy();
  });
});
