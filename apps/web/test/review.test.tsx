import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { fixtureDetail, fixtureItems, resetFixtures } from '../app/data/fixtures';
import { ReviewPage } from '../app/features/review/ReviewPage';
import { SessionProvider } from '../app/lib/session';
import type { Role } from '../app/lib/types';
import { axeViolations } from './axe';

// The viewer's geometry is tested in viewer.test.tsx; here pdf.js and the network are stand-ins.
vi.mock('unpdf', () => ({
  getDocumentProxy: async () => ({
    numPages: 1,
    destroy: async () => {},
    getPage: async () => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
    }),
  }),
}));

function mem(role: Role): Storage {
  const m = new Map<string, string>([
    ['concord.session.v1', JSON.stringify({ role, tokens: { [role]: 't' } })],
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
function renderReview(id: string, role: Role = 'cfo') {
  const router = createMemoryRouter(
    [
      { path: '/queue', element: <h1>queue page</h1> },
      {
        path: '/queue/:invoiceId',
        element: (
          <main>
            <ReviewPage />
          </main>
        ),
      },
    ],
    { initialEntries: [`/queue/${encodeURIComponent(id)}`] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem(role)}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
beforeEach(() => {
  resetFixtures();
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array([37]), { status: 200 }));
  HTMLCanvasElement.prototype.getContext = (() => ({ setTransform() {} })) as never;
});

const withPo = () =>
  fixtureItems().find((i) => i.status === 'exception' && fixtureDetail(i.id)?.po) as ReturnType<
    typeof fixtureItems
  >[number];
const noPo = () =>
  fixtureItems().find((i) => i.status === 'exception' && !fixtureDetail(i.id)?.po) as ReturnType<
    typeof fixtureItems
  >[number];

describe('Review (fixtures)', () => {
  it('shows the header, exceptions, checks, every header field, lines and an empty decisions list', async () => {
    const it = withPo();
    renderReview(it.id);
    await screen.findByRole('heading', { name: 'Checks' });
    expect(screen.getByRole('note').textContent).toMatch(/placeholders/);
    expect(screen.getByRole('heading', { name: it.vendorName ?? '' })).toBeTruthy();
    expect(screen.getAllByRole('article').length).toBe(fixtureDetail(it.id)?.exceptions.length);
    expect(screen.getByText('Grand total')).toBeTruthy();
    expect(screen.getByRole('table', { name: /Invoice lines/ })).toBeTruthy();
    expect(screen.getByText('No one has decided on this invoice yet.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Fit width' })).toBeTruthy();
  });

  it('marks an open exception as failed in Checks, and says line checks did not run without a PO', async () => {
    const it = noPo();
    renderReview(it.id);
    await screen.findByRole('heading', { name: 'Checks' });
    expect(
      screen.getByText(
        /No purchase order, so line, price, quantity and receipt checks did not run/,
      ),
    ).toBeTruthy();
    const checks = screen
      .getByRole('heading', { name: 'Checks' })
      .closest('section') as HTMLElement;
    expect(within(checks).queryByText('Prices within tolerance')).toBeNull();
    expect(within(checks).getAllByText(/needs a decision/).length).toBeGreaterThan(0);
  });

  it('holding records a decision that then shows in the list (G8)', async () => {
    const it = withPo();
    renderReview(it.id, 'manager');
    await screen.findByRole('heading', { name: 'Checks' });
    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    const dlg = await screen.findByRole('dialog', { name: 'Hold this invoice?' });
    fireEvent.change(within(dlg).getByLabelText('Reason'), {
      target: { value: 'Checking the PO' },
    });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Hold' }));
    await waitFor(() => expect(fixtureItems().find((i) => i.id === it.id)?.status).toBe('on_hold'));
    expect(fixtureDetail(it.id)?.decisions.at(-1)?.action).toBe('hold');
    await screen.findByRole('heading', { name: 'queue page' });
  });

  it('a clerk cannot approve an invoice that needs a higher role', async () => {
    const it = fixtureItems().find(
      (i) => i.status === 'exception' && i.requiredRole !== 'clerk',
    ) as ReturnType<typeof fixtureItems>[number];
    renderReview(it.id, 'clerk');
    await screen.findByRole('heading', { name: 'Checks' });
    expect(
      (screen.getByRole('button', { name: /^Approve (as billed|and waive)$/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('a clerk can hold a CFO-tier invoice, but not reject or approve it', async () => {
    const it = fixtureItems().find(
      (i) => i.status === 'exception' && i.requiredRole === 'cfo',
    ) as ReturnType<typeof fixtureItems>[number];
    renderReview(it.id, 'clerk');
    await screen.findByRole('heading', { name: 'Checks' });
    expect((screen.getByRole('button', { name: 'Hold' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect((screen.getByRole('button', { name: /^Reject/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole('button', { name: /^Approve (as billed|and waive)$/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    const dlg = await screen.findByRole('dialog', { name: 'Hold this invoice?' });
    fireEvent.change(within(dlg).getByLabelText('Reason'), {
      target: { value: 'Stopping payment' },
    });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Hold' }));
    await waitFor(() => expect(fixtureItems().find((i) => i.id === it.id)?.status).toBe('on_hold'));
  });

  it('an unknown invoice says so and links back to the queue', async () => {
    renderReview('nope');
    await screen.findByText('Could not load this invoice');
    expect(screen.getByRole('link', { name: 'Back to the queue' }).getAttribute('href')).toBe(
      '/queue',
    );
  });

  it('has no axe violations', async () => {
    renderReview(withPo().id);
    await screen.findByRole('heading', { name: 'Checks' });
    expect(await axeViolations()).toEqual([]);
  });

  it('E corrects the field under the pointer with a PATCH and no lineNo for a header field', async () => {
    const it = withPo();
    const calls: { url: string; method: string; body: string }[] = [];
    vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        calls.push({ url: new URL(u).pathname, method: 'PATCH', body: String(init.body) });
        return new Response('{}', {
          status: 400,
          headers: { 'content-type': 'application/problem+json' },
        });
      }
      return new Response(new Uint8Array([37]), { status: 200 });
    });
    renderReview(it.id);
    await screen.findByRole('heading', { name: 'Checks' });
    // With no field under the pointer E does nothing.
    fireEvent.keyDown(document, { key: 'e' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.mouseEnter(document.getElementById('fld-header.invoiceNumber') as HTMLElement);
    fireEvent.keyDown(document, { key: 'e' });
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'INV-FIXED-1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.url).toBe(`/v1/invoices/${encodeURIComponent(it.id)}/fields/invoiceNumber`);
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ value: 'INV-FIXED-1' });
  });

  it('E on a line asks which field and sends lineNo', async () => {
    const it = withPo();
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        calls.push(String(init.body));
        return new Response('{}', { status: 400 });
      }
      return new Response(new Uint8Array([37]), { status: 200 });
    });
    renderReview(it.id);
    await screen.findByRole('heading', { name: 'Checks' });
    fireEvent.mouseEnter(document.getElementById('fld-line.1') as HTMLElement);
    fireEvent.keyDown(document, { key: 'e' });
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '2500' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(JSON.parse(calls[0] ?? '{}')).toEqual({ lineNo: 1, value: '2500' });
  });
});

// A matched fixture with its master link removed: the printed supplier name is the generator's own.
let dropMaster = false;
vi.mock('../app/data/hooks', async (orig) => {
  const real = await orig<typeof import('../app/data/hooks')>();
  return {
    ...real,
    useInvoiceDetail: (id: string | null) => {
      const r = real.useInvoiceDetail(id);
      return dropMaster && r.data ? { ...r, data: { ...r.data, vendor: null } } : r;
    },
  };
});

describe('vendor not in the master (fidelity pass, item 5)', () => {
  const matched = () =>
    fixtureItems().find((i) => {
      const d = fixtureDetail(i.id);
      return d?.vendor && d.header.supplierName?.raw;
    });
  it('shows the supplier name as printed, with a "not in vendor master" marker', async () => {
    const it = matched();
    if (!it)
      throw new Error('the dev split has no invoice with a master vendor and a printed name');
    dropMaster = true;
    try {
      renderReview(it.id);
      await screen.findByRole('heading', { name: 'Checks' });
      const printed = fixtureDetail(it.id)?.header.supplierName?.raw as string;
      expect(screen.getByRole('heading', { name: new RegExp(printed) })).toBeTruthy();
      expect(screen.getByText('not in vendor master')).toBeTruthy();
      expect(screen.queryByText('Unknown vendor')).toBeNull();
    } finally {
      dropMaster = false;
    }
  });
  it('a matched vendor shows the master name and no marker', async () => {
    const it = matched();
    if (!it) throw new Error('no matched fixture');
    renderReview(it.id);
    await screen.findByRole('heading', { name: 'Checks' });
    expect(screen.queryByText('not in vendor master')).toBeNull();
  });
});
