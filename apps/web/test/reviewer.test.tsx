import { fireEvent, render, screen, within } from '@testing-library/react';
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
  const [session, toast, shell, drop, queue, issues, live, review, batch, hint, appShell] =
    await Promise.all([
      import('../app/lib/session'),
      import('../app/components/ui/Toast'),
      import('../app/components/shell/RoleSwitcher'),
      import('../app/features/drop/DropPage'),
      import('../app/features/queue/QueuePage'),
      import('../app/features/issues/IssuesPage'),
      import('../app/features/live/LivePage'),
      import('../app/features/review/ReviewPage'),
      import('../app/lib/batch'),
      import('../app/components/shell/RoleHint'),
      import('../app/components/shell/AppShell'),
    ]);
  return { session, toast, shell, drop, queue, issues, live, review, batch, hint, appShell };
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

/** The switcher and the hint: separate components (the hint is a row of the header), one shared flag. */
function Pair({ m }: { m: Mods }) {
  return (
    <>
      <m.shell.RoleSwitcher />
      <m.hint.RoleHint />
    </>
  );
}

describe('role hint', () => {
  async function withVisitorBatch() {
    const m = await load();
    m.batch.setCurrentBatchId('bat_s');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    return m;
  }

  it('shows once for a visitor, can be dismissed, and stays dismissed', async () => {
    const m = await withVisitorBatch();
    const first = mount(m, <Pair m={m} />, mem());
    const hint = screen.getByText(/You're acting as Manager/).parentElement as HTMLElement;
    expect(hint.textContent).toMatch(
      /You're acting as Manager\. Switch to Clerk to see what needs a higher approver\./,
    );
    fireEvent.click(within(hint).getByRole('button', { name: 'Got it' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
    expect(sessionStorage.getItem('concord.roleHint.v1')).toBe('1');
    first.unmount();
    mount(m, <Pair m={m} />, mem());
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
  });

  it('picking a role also dismisses it', async () => {
    const m = await withVisitorBatch();
    mount(m, <Pair m={m} />, mem());
    fireEvent.click(screen.getByRole('button', { name: /Manager/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Clerk' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
  });

  it('is not shown in admin mode', async () => {
    const m = await withVisitorBatch();
    mount(m, <Pair m={m} />, mem({ 'concord.admin': '1' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
  });
});

describe('role hint in the header', () => {
  /** The real shell around a page, as a visitor with a sample batch of their own. */
  async function inShell(storage = mem()) {
    const m = await load();
    m.batch.setCurrentBatchId('bat_s');
    m.batch.setVisitorToken('bat_s', 'vis_abc');
    const router = createMemoryRouter(
      [{ element: <m.appShell.AppShell />, children: [{ path: '/x', element: <h1>a page</h1> }] }],
      { initialEntries: ['/x'] },
    );
    render(
      <m.toast.ToastProvider>
        <m.session.SessionProvider baseUrl="http://api.test" storage={storage}>
          <RouterProvider router={router} />
        </m.session.SessionProvider>
      </m.toast.ToastProvider>,
    );
    return m;
  }
  const header = () => screen.getByRole('banner');
  const hintEl = () => screen.getByText(/You're acting as Manager/).parentElement as HTMLElement;

  // jsdom has no layout, so what it can guard is the structure that rules overlap out: the hint is a
  // row of the header in normal flow, not a layer above the page. The geometry itself (elementFromPoint
  // on Live, Queue and Review at 1280 to 1440 px) is scripts/role-hint-check.ts, in real Chrome.
  it('is a row of the header, outside the page body, and in normal flow', async () => {
    await inShell();
    const hint = hintEl();
    expect(within(header()).getByRole('status')).toBe(hint);
    expect(screen.getByRole('main').contains(hint)).toBe(false);
    for (let e: HTMLElement | null = hint; e && e !== header(); e = e.parentElement) {
      expect(e.className).not.toMatch(/\b(absolute|fixed|sticky)\b/);
    }
  });

  it('sits after the pills in the header, so it is under the role switcher', async () => {
    await inShell();
    const pill = within(header()).getByRole('button', { name: /Manager/ });
    expect(pill.compareDocumentPosition(hintEl()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The arrow is decoration.
    expect(hintEl().querySelector('span[aria-hidden="true"]')).not.toBeNull();
  });

  it('takes no room once dismissed, or when there is nothing to say', async () => {
    const row = () => header().querySelector('.basis-full') as HTMLElement;
    await inShell();
    expect(row().childElementCount).toBe(1);
    fireEvent.click(within(hintEl()).getByRole('button', { name: 'Got it' }));
    expect(row().childElementCount).toBe(0);
    expect(sessionStorage.getItem('concord.roleHint.v1')).toBe('1');
  });

  it('picking a role in the switcher dismisses the hint in the header row', async () => {
    await inShell();
    fireEvent.click(within(header()).getByRole('button', { name: /Manager/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Clerk' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
    expect(sessionStorage.getItem('concord.roleHint.v1')).toBe('1');
  });

  it('is not drawn in admin mode', async () => {
    await inShell(mem({ 'concord.admin': '1' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
  });

  it('with storage blocked, "Got it" still dismisses it for the page load', async () => {
    await inShell();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    fireEvent.click(within(hintEl()).getByRole('button', { name: 'Got it' }));
    expect(screen.queryByText(/You're acting as Manager/)).toBeNull();
    set.mockRestore();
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

  it('admin: keeps "Upload invoices" linking to Drop', async () => {
    await shell(mem({ 'concord.admin': '1' }));
    expect(screen.getByRole('link', { name: 'Upload invoices' }).getAttribute('href')).toBe(
      '/drop',
    );
    expect(screen.queryByRole('button', { name: 'Run the sample batch' })).toBeNull();
  });
});
