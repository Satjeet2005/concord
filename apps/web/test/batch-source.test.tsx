import { InvoiceStatus } from '@concord/contracts';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * useBatchSource against a mocked API, with the fixtures switched off (VITE_USE_API). The modules are
 * imported after the env is stubbed, because USE_FIXTURES is fixed when `data/source.ts` loads.
 */
const batch = (id: string, source: string) => ({
  id,
  name: null,
  source,
  status: 'processing',
  workflowId: null,
  createdAt: 1,
  completedAt: null,
  counts: {
    documents: 0,
    invoices: Object.fromEntries(InvoiceStatus.options.map((k) => [k, 0])),
  },
});
const SAMPLE = 'Sample batch · recorded model responses';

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

/** Builds the harness component from the freshly imported modules (they differ after resetModules). */
function harness(
  useBatchSource: (id: string | null) => 'upload' | 'sample' | null,
  SourceLabel: (p: { source: 'upload' | 'sample' | null }) => React.ReactNode,
) {
  return function Harness({ id }: { id: string | null }) {
    return <>{SourceLabel({ source: useBatchSource(id) })}</>;
  };
}

async function setup() {
  vi.resetModules();
  vi.stubEnv('VITE_USE_API', '1');
  const [{ useBatchSource }, { SourceLabel }, { SessionProvider }, { ToastProvider }] =
    await Promise.all([
      import('../app/data/hooks'),
      import('../app/features/live/SourceLabel'),
      import('../app/lib/session'),
      import('../app/components/ui/Toast'),
    ]);
  const Harness = harness(useBatchSource, SourceLabel);
  const ui = (id: string | null) => (
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <Harness id={id} />
      </SessionProvider>
    </ToastProvider>
  );
  return ui;
}

const problem = (status: number) =>
  Response.json(
    { type: 'about:blank', title: 'x', status, code: 'X', detail: 'x' },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const noLabel = () => {
  expect(screen.queryByText(SAMPLE)).toBeNull();
  expect(screen.queryByText('Live model')).toBeNull();
};

beforeEach(() => vi.useRealTimers());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('useBatchSource (API mode, mocked fetch)', () => {
  it("'upload' shows Live model and asks for the right batch", async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      urls.push(new URL(u).pathname);
      return Response.json(batch('bat_u', 'upload'));
    });
    const ui = await setup();
    render(ui('bat_u'));
    expect(await screen.findByText('Live model')).toBeTruthy();
    expect(urls).toEqual(['/v1/batches/bat_u']);
  });

  it("'sample' shows the sample label", async () => {
    vi.stubGlobal('fetch', async () => Response.json(batch('bat_s', 'sample')));
    const ui = await setup();
    render(ui('bat_s'));
    expect(await screen.findByText(SAMPLE)).toBeTruthy();
  });

  it.each([404, 500])('a %i shows no label', async (status) => {
    const fetchSpy = vi.fn(async () => problem(status));
    vi.stubGlobal('fetch', fetchSpy);
    const ui = await setup();
    render(ui('bat_x'));
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    noLabel();
  });

  it('a slow response shows nothing, then the right label; never the wrong one first', async () => {
    let release: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => (release = r)));
    const ui = await setup();
    render(ui('bat_slow'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    noLabel(); // pending: no default label either way
    await act(async () => release(Response.json(batch('bat_slow', 'upload'))));
    expect(await screen.findByText('Live model')).toBeTruthy();
    expect(screen.queryByText(SAMPLE)).toBeNull();
  });

  it('switching batches drops the old label at once and ignores a late answer for the old batch', async () => {
    const pending = new Map<string, (r: Response) => void>();
    vi.stubGlobal('fetch', (u: string) => {
      const id = new URL(u).pathname.split('/').pop() as string;
      if (id === 'bat_a') return Promise.resolve(Response.json(batch('bat_a', 'sample')));
      return new Promise<Response>((r) => pending.set(id, r));
    });
    const ui = await setup();
    const { rerender } = render(ui('bat_a'));
    expect(await screen.findByText(SAMPLE)).toBeTruthy();
    rerender(ui('bat_b'));
    noLabel(); // bat_b has not answered: bat_a's label must not linger
    await act(async () => pending.get('bat_b')?.(Response.json(batch('bat_b', 'upload'))));
    expect(await screen.findByText('Live model')).toBeTruthy();
  });

  it('no batch id: no request and no label', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const ui = await setup();
    render(ui(null));
    await act(async () => {});
    expect(fetchSpy).not.toHaveBeenCalled();
    noLabel();
  });
});
