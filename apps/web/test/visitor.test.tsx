import { InvoiceStatus } from '@concord/contracts';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The visitor token (decision 0048) against a mocked fetch, with the fixtures switched off
 * (VITE_USE_API). Modules are imported after the env is stubbed: USE_FIXTURES is fixed on load.
 */
function mem(roleTokens: Record<string, string> = {}): Storage {
  const m = new Map<string, string>([
    ['concord.session.v1', JSON.stringify({ role: 'clerk', tokens: roleTokens })],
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

async function load() {
  vi.resetModules();
  vi.stubEnv('VITE_USE_API', '1');
  const [{ SessionProvider, useSession }, batch, { ToastProvider }, foreign, { AskPanel }] =
    await Promise.all([
      import('../app/lib/session'),
      import('../app/lib/batch'),
      import('../app/components/ui/Toast'),
      import('../app/features/batch/ForeignBatch'),
      import('../app/features/ask/AskPanel'),
    ]);
  const { VendorLabel } = await import('../app/components/ui/VendorLabel');
  return { SessionProvider, useSession, batch, ToastProvider, foreign, AskPanel, VendorLabel };
}

type Mods = Awaited<ReturnType<typeof load>>;

function mount(m: Mods, el: React.ReactElement, roleTokens: Record<string, string> = {}) {
  const router = createMemoryRouter(
    [
      { path: '/x', element: <main>{el}</main> },
      { path: '/live', element: <h1>live page</h1> },
    ],
    { initialEntries: ['/x'] },
  );
  return render(
    <m.ToastProvider>
      <m.SessionProvider baseUrl="http://api.test" storage={mem(roleTokens)}>
        <RouterProvider router={router} />
      </m.SessionProvider>
    </m.ToastProvider>,
  );
}

const calls: { path: string; headers: Headers }[] = [];
const batchBody = {
  id: 'bat_s',
  name: null,
  source: 'sample',
  status: 'processing',
  workflowId: null,
  createdAt: 1,
  completedAt: null,
  counts: {
    documents: 0,
    invoices: Object.fromEntries(InvoiceStatus.options.map((k) => [k, 0])),
  },
};

beforeEach(() => {
  calls.length = 0;
  sessionStorage.clear();
  vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
    const path = new URL(u).pathname;
    calls.push({ path, headers: new Headers(init?.headers) });
    if (path === '/v1/batches/sample')
      return Response.json({ batchId: 'bat_s', visitorToken: 'vis_abc' }, { status: 202 });
    return Response.json(batchBody);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function Probe({ m }: { m: Mods }) {
  const { endpoints, role, setRole, authToken, visitor } = m.useSession();
  return (
    <div>
      <output aria-label="state">{`${role}|${visitor}|${authToken()}`}</output>
      <button type="button" onClick={() => endpoints.getBatch('bat_s')}>
        read
      </button>
      <button type="button" onClick={() => setRole('manager')}>
        manager
      </button>
    </div>
  );
}

describe('visitor token store', () => {
  it('is kept per batch and offered for that batch only', async () => {
    const { batch } = await load();
    batch.setVisitorToken('bat_s', 'vis_abc');
    expect(batch.getVisitorToken('bat_s')).toBe('vis_abc');
    expect(batch.getVisitorToken('bat_other')).toBeNull();
    batch.setVisitorToken('bat_s', null);
    expect(batch.getVisitorToken('bat_s')).toBeNull();
  });

  it('survives blocked storage without throwing', async () => {
    const { batch } = await load();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => batch.setVisitorToken('bat_s', 'vis_abc')).not.toThrow();
    vi.restoreAllMocks();
  });
});

describe('requests with a visitor token', () => {
  it('sends Bearer and X-Concord-Role for the current batch', async () => {
    const m = await load();
    m.batch.setCurrentBatchId('bat_s');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    mount(m, <Probe m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'manager' }));
    fireEvent.click(screen.getByRole('button', { name: 'read' }));
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer vis_abc');
    expect(calls[0]?.headers.get('x-concord-role')).toBe('manager');
    expect(screen.getByLabelText('state').textContent).toBe('manager|true|vis_abc');
  });

  it('a role token wins and sends no role header', async () => {
    const m = await load();
    m.batch.setCurrentBatchId('bat_s');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    mount(m, <Probe m={m} />, { clerk: 'clerk_tok' });
    fireEvent.click(screen.getByRole('button', { name: 'read' }));
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer clerk_tok');
    expect(calls[0]?.headers.get('x-concord-role')).toBeNull();
  });

  it('does not offer the token for another batch', async () => {
    const m = await load();
    m.batch.setCurrentBatchId('bat_other');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    mount(m, <Probe m={m} />);
    expect(screen.getByLabelText('state').textContent).toBe('clerk|false|null');
  });
});

describe('a batch this session has no token for', () => {
  it('shows the foreign-batch page with the CTA, and fires no read', async () => {
    const m = await load();
    m.batch.setCurrentBatchId('bat_shared');
    const { BatchGate } = m.foreign;
    mount(
      m,
      <BatchGate>
        <p>queue content</p>
      </BatchGate>,
    );
    expect(
      screen.getByRole('heading', { name: 'This sample batch belongs to another session' }),
    ).toBeTruthy();
    expect(screen.queryByText('queue content')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Run your own sample batch' }));
    await screen.findByRole('heading', { name: 'live page' });
    expect(calls.map((c) => c.path)).toEqual(['/v1/batches/sample']);
    expect(m.batch.getVisitorToken('bat_s')).toBe('vis_abc');
  });

  it('shows the screen when the session holds the batch token', async () => {
    const m = await load();
    m.batch.setCurrentBatchId('bat_s');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    const { BatchGate } = m.foreign;
    mount(
      m,
      <BatchGate>
        <p>queue content</p>
      </BatchGate>,
    );
    expect(screen.getByText('queue content')).toBeTruthy();
  });
});

describe('Ask at the visitor daily cap', () => {
  it("shows the server's sentence and stops asking", async () => {
    const m = await load();
    m.batch.setCurrentBatchId('bat_s');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
      calls.push({ path: new URL(u).pathname, headers: new Headers(init?.headers) });
      return Response.json(
        {
          type: 'about:blank',
          title: 'Rate limited',
          status: 429,
          code: 'RATE_LIMITED',
          scope: 'visitor-daily',
          detail: "Ask's daily demo limit is reached. Try again tomorrow.",
        },
        { status: 429, headers: { 'content-type': 'application/problem+json' } },
      );
    });
    mount(m, <m.AskPanel />);
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Ask's daily demo limit is reached/);
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer vis_abc');
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Again' } });
    expect((screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {});
    expect(calls.length).toBe(1);
  });
});

describe('printed supplier name', () => {
  it('marks a supplier that is not in the vendor master', async () => {
    const m = await load();
    render(<m.VendorLabel item={{ vendorName: null, supplierName: 'Shree Traders' }} />);
    expect(screen.getByText('Shree Traders')).toBeTruthy();
    expect(screen.getByText('not in vendor master')).toBeTruthy();
  });

  it('shows the master name plainly, and Unknown vendor when nothing was read', async () => {
    const m = await load();
    const { unmount } = render(
      <m.VendorLabel item={{ vendorName: 'Acme Ltd', supplierName: 'ACME LTD.' }} />,
    );
    expect(screen.getByText('Acme Ltd')).toBeTruthy();
    expect(screen.queryByText('not in vendor master')).toBeNull();
    unmount();
    render(<m.VendorLabel item={{ vendorName: null, supplierName: null }} />);
    expect(screen.getByText('Unknown vendor')).toBeTruthy();
    expect(screen.queryByText('not in vendor master')).toBeNull();
  });
});
