import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { LandingPage } from '../app/features/landing/LandingPage';
import { SessionProvider } from '../app/lib/session';
import { FakeSocket, FakeWS } from './fakeSocket';

/** The sample button's flat ink style, and Live before the first event of a sample batch. */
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

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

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
