import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Reviewer experience: zero setup for visitors, today's setup controls in admin mode (`?admin=1` or a
 * role token). Mocked fetch, fixtures off (VITE_USE_API); modules load after the env is stubbed.
 */
function mem(init: Record<string, string> = {}): Storage {
  const m = new Map<string, string>(Object.entries(init));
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
  const [session, toast, shell, drop, queue, issues, live, review, batch] = await Promise.all([
    import('../app/lib/session'),
    import('../app/components/ui/Toast'),
    import('../app/components/shell/RoleSwitcher'),
    import('../app/features/drop/DropPage'),
    import('../app/features/queue/QueuePage'),
    import('../app/features/issues/IssuesPage'),
    import('../app/features/live/LivePage'),
    import('../app/features/review/ReviewPage'),
    import('../app/lib/batch'),
  ]);
  return { session, toast, shell, drop, queue, issues, live, review, batch };
}
type Mods = Awaited<ReturnType<typeof load>>;

function mount(m: Mods, el: React.ReactElement, storage: Storage, path = '/x') {
  const router = createMemoryRouter(
    [
      { path: '/x', element: <main>{el}</main> },
      { path: '/queue/:invoiceId', element: <main>{el}</main> },
      { path: '/live', element: <h1>live page</h1> },
    ],
    { initialEntries: [path] },
  );
  return render(
    <m.toast.ToastProvider>
      <m.session.SessionProvider baseUrl="http://api.test" storage={storage}>
        <RouterProvider router={router} />
      </m.session.SessionProvider>
    </m.toast.ToastProvider>,
  );
}

const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('fetch', async (u: string) => {
    const path = new URL(u).pathname;
    calls.push(path);
    return Response.json({ batchId: 'bat_s', visitorToken: 'vis_abc' }, { status: 202 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function Who({ m }: { m: Mods }) {
  const { role, admin } = m.session.useSession();
  return <output aria-label="who">{`${role}|${admin}`}</output>;
}

describe('role switcher: visitor vs admin', () => {
  it('visitor: Manager by default, no token form, no "no token" labels', async () => {
    const m = await load();
    mount(
      m,
      <>
        <Who m={m} />
        <m.shell.RoleSwitcher />
      </>,
      mem(),
    );
    expect(screen.getByLabelText('who').textContent).toBe('manager|false');
    fireEvent.click(screen.getByRole('button', { name: /Manager/ }));
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Clerk',
      'Manager',
      'CFO',
    ]);
    expect(screen.queryByText(/no token/i)).toBeNull();
    expect(screen.queryByLabelText(/demo token/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use token' })).toBeNull();
  });

  it('the role choice is kept in sessionStorage', async () => {
    const m = await load();
    const storage = mem();
    mount(m, <m.shell.RoleSwitcher />, storage);
    fireEvent.click(screen.getByRole('button', { name: /Manager/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'CFO' }));
    expect(JSON.parse(storage.getItem('concord.session.v1') as string).role).toBe('cfo');
  });

  it('admin (?admin=1): token form and "no token" labels, Clerk by default, flag remembered', async () => {
    window.history.replaceState({}, '', '/?admin=1');
    const m = await load();
    const storage = mem();
    mount(
      m,
      <>
        <Who m={m} />
        <m.shell.RoleSwitcher />
      </>,
      storage,
    );
    expect(screen.getByLabelText('who').textContent).toBe('clerk|true');
    expect(storage.getItem('concord.admin')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: /Clerk/ }));
    expect(screen.getByLabelText(/Paste the Clerk demo token/)).toBeTruthy();
    expect(screen.getAllByText(/no token/i).length).toBeGreaterThan(0);
  });

  it('a stored admin flag keeps admin mode without the query', async () => {
    const m = await load();
    mount(m, <Who m={m} />, mem({ 'concord.admin': '1' }));
    expect(screen.getByLabelText('who').textContent).toBe('clerk|true');
  });

  it('a held role token is admin mode', async () => {
    const m = await load();
    mount(
      m,
      <Who m={m} />,
      mem({ 'concord.session.v1': JSON.stringify({ role: 'clerk', tokens: { clerk: 't' } }) }),
    );
    expect(screen.getByLabelText('who').textContent).toBe('clerk|true');
  });
});

describe('role hint', () => {
  async function withVisitorBatch() {
    const m = await load();
    m.batch.setCurrentBatchId('bat_s');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    return m;
  }

  it('shows once for a visitor, can be dismissed, and stays dismissed', async () => {
    const m = await withVisitorBatch();
    const first = mount(m, <m.shell.RoleSwitcher />, mem());
    const hint = screen.getByText(/You're acting as Manager/).parentElement as HTMLElement;
    expect(hint.textContent).toMatch(
      /You're acting as Manager\. Switch to Clerk to see what needs a higher approver\./,
    );
    fireEvent.click(within(hint).getByRole('button', { name: 'Got it' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
    expect(sessionStorage.getItem('concord.roleHint.v1')).toBe('1');
    first.unmount();
    mount(m, <m.shell.RoleSwitcher />, mem());
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
  });

  it('picking a role also dismisses it', async () => {
    const m = await withVisitorBatch();
    mount(m, <m.shell.RoleSwitcher />, mem());
    fireEvent.click(screen.getByRole('button', { name: /Manager/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Clerk' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
  });

  it('is not shown in admin mode', async () => {
    const m = await withVisitorBatch();
    mount(m, <m.shell.RoleSwitcher />, mem({ 'concord.admin': '1' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
  });
});

describe('Drop', () => {
  it('visitor: no Browse PDFs, no file input, the explanation and the sample CTA', async () => {
    const m = await load();
    mount(m, <m.drop.DropPage />, mem());
    expect(screen.queryByRole('button', { name: 'Browse PDFs' })).toBeNull();
    expect(screen.queryByLabelText('Choose PDF files')).toBeNull();
    expect(
      screen.getByText(/Uploading your own PDFs is off in the public demo \(free-tier model/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load sample batch' }));
    await screen.findByRole('heading', { name: 'live page' });
    expect(calls).toEqual(['/v1/batches/sample']);
  });

  it('admin keeps Browse PDFs and the file input', async () => {
    const m = await load();
    mount(m, <m.drop.DropPage />, mem({ 'concord.admin': '1' }));
    expect(screen.getByRole('button', { name: 'Browse PDFs' })).toBeTruthy();
    expect(document.querySelector('input[type=file]')).not.toBeNull();
    expect(screen.queryByText(/Uploading your own PDFs is off/)).toBeNull();
  });
});

describe('no current batch: one way forward', () => {
  const cases: [string, (m: Mods) => React.ReactElement, string | undefined][] = [
    ['Queue', (m) => <m.queue.QueuePage />, undefined],
    ['Issues', (m) => <m.issues.IssuesPage />, undefined],
    ['Live', (m) => <m.live.LivePage />, undefined],
    ['Review', (m) => <m.review.ReviewPage />, '/queue/inv_1'],
  ];
  it.each(cases)(
    '%s shows one "Run the sample batch" button that starts one',
    async (_n, el, path) => {
      const m = await load();
      mount(m, el(m), mem(), path);
      const btn = await screen.findByRole('button', { name: 'Run the sample batch' });
      expect(screen.getAllByRole('button', { name: /sample batch/i })).toHaveLength(1);
      expect(screen.queryByRole('link', { name: 'Go to Drop' })).toBeNull();
      fireEvent.click(btn);
      await screen.findByRole('heading', { name: 'live page' });
      expect(calls[0]).toBe('/v1/batches/sample');
      expect(m.batch.getVisitorToken('bat_s')).toBe('vis_abc');
    },
  );

  it('shows the limit message when the sample is refused', async () => {
    const m = await load();
    vi.stubGlobal('fetch', async () =>
      Response.json(
        {
          code: 'RATE_LIMITED',
          detail: 'Daily limit; try again tomorrow.',
          title: 'x',
          status: 429,
        },
        { status: 429, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    mount(m, <m.queue.QueuePage />, mem());
    fireEvent.click(await screen.findByRole('button', { name: 'Run the sample batch' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Daily limit/));
  });
});

describe('header pill', () => {
  async function shell(storage: Storage, path = '/queue') {
    const m = await load();
    const { AppShell } = await import('../app/components/shell/AppShell');
    const router = createMemoryRouter(
      [
        {
          element: <AppShell />,
          children: ['/queue', '/drop'].map((p) => ({ path: p, element: <h1>{p}</h1> })),
        },
        { path: '/live', element: <h1>live page</h1> },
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
  }

  it('visitor: "Run the sample batch" starts a batch, and there is no Upload pill', async () => {
    await shell(mem());
    expect(screen.queryByRole('link', { name: 'Upload invoices' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    await screen.findByRole('heading', { name: 'live page' });
    expect(calls[0]).toBe('/v1/batches/sample');
  });

  it('visitor: a 429 shows the limit message', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json(
        {
          code: 'RATE_LIMITED',
          detail: 'Daily limit; try again tomorrow.',
          title: 'x',
          status: 429,
        },
        { status: 429, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    await shell(mem());
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample batch' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Daily limit/));
  });

  it('admin: keeps "Upload invoices" linking to Drop', async () => {
    await shell(mem({ 'concord.admin': '1' }));
    expect(screen.getByRole('link', { name: 'Upload invoices' }).getAttribute('href')).toBe(
      '/drop',
    );
    expect(screen.queryByRole('button', { name: 'Run the sample batch' })).toBeNull();
  });
});
