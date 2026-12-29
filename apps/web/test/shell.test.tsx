import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '../app/components/shell/AppShell';
import { ConnectionBanner, QuotaBanner } from '../app/components/shell/Banners';
import { ToastProvider } from '../app/components/ui/Toast';
import { createApi } from '../app/lib/api';
import { SessionProvider, useSession } from '../app/lib/session';
import { axeViolations } from './axe';

function memStorage(): Storage {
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

function Probe() {
  const s = useSession();
  return (
    <output aria-label="probe">{`${s.role}:${s.hasToken}:${s.tokenFor(s.role) ?? ''}`}</output>
  );
}

function renderShell(path = '/queue', storage = memStorage()) {
  const router = createMemoryRouter(
    [
      {
        element: (
          <ToastProvider>
            <SessionProvider baseUrl="http://api.test" storage={storage}>
              <Probe />
              <AppShell
                issueCount={3}
                invoices={[
                  { id: 'inv_1', vendorName: 'Ahuja Impex Ltd', invoiceNumber: 'INV 179' },
                ]}
              />
            </SessionProvider>
          </ToastProvider>
        ),
        children: ['/queue', '/issues', '/drop', '/live', '/impact', '/evals']
          .map((p) => ({ path: p, element: <h1>{p}</h1> }))
          .concat([{ path: '/queue/:id', element: <h1>review</h1> }]),
      },
    ],
    { initialEntries: [path] },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, storage, ...view };
}

describe('AppShell', () => {
  it('shows the six rail destinations, marks the active one, and badges Issues', async () => {
    renderShell('/issues');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(nav.querySelectorAll('a')).toHaveLength(6);
    expect(screen.getByRole('link', { name: /Issues/ }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: /Issues/ }).textContent).toContain('3 open issues');
    expect(screen.queryByRole('link', { name: /Policy/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /notification/i })).toBeNull();
  });

  it('has no axe violations', async () => {
    renderShell();
    expect(await axeViolations()).toEqual([]);
  });

  it('opens the palette with Ctrl+K and /, filters, and navigates with the keyboard', async () => {
    const { router } = renderShell('/queue');
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    const box = await screen.findByRole('combobox', { name: /Search screens/ });
    fireEvent.change(box, { target: { value: 'ahuja' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/queue/inv_1'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.keyDown(document.body, { key: '/' });
    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeTruthy();
  });

  it('ignores "/" while typing in a field', () => {
    renderShell();
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    fireEvent.keyDown(input, { key: '/' });
    expect(screen.queryByRole('dialog')).toBeNull();
    input.remove();
  });

  it('closes the palette with Esc and returns focus', async () => {
    renderShell();
    const trigger = screen.getByRole('button', { name: /Search screens and invoices/ });
    trigger.focus();
    fireEvent.click(trigger);
    const box = await screen.findByRole('combobox');
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Help', () => {
  it('opens a static shortcuts sheet from the rail and with ?, and is axe clean', async () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(sheet.textContent).toContain('Approve');
    expect(await axeViolations()).toEqual([]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.keyDown(document.body, { key: '?' });
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
  });
});

describe('role switcher', () => {
  it('admin mode: switches role, asks for a missing token, and keeps it in session storage', async () => {
    const adminStorage = memStorage();
    adminStorage.setItem('concord.admin', '1');
    const { storage } = renderShell('/queue', adminStorage);
    expect(screen.getByLabelText('probe').textContent).toBe('clerk:false:');
    fireEvent.click(screen.getByRole('button', { name: /Clerk/ }));
    fireEvent.change(screen.getByLabelText(/Paste the Clerk demo token/), {
      target: { value: ' secret-clerk ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use token' }));
    expect(screen.getByLabelText('probe').textContent).toBe('clerk:true:secret-clerk');
    fireEvent.click(screen.getByRole('radio', { name: /Manager/ }));
    expect(screen.getByLabelText('probe').textContent).toBe('manager:false:');
    expect(JSON.parse(storage.getItem('concord.session.v1') as string)).toMatchObject({
      role: 'manager',
      tokens: { clerk: 'secret-clerk' },
    });
  });

  it('restores the saved role on the next load', () => {
    const storage = memStorage();
    storage.setItem('concord.session.v1', JSON.stringify({ role: 'cfo', tokens: { cfo: 't' } }));
    renderShell('/queue', storage);
    expect(screen.getByLabelText('probe').textContent).toBe('cfo:true:t');
  });
});

describe('banners', () => {
  it('quota banner says what happened and when it resets', () => {
    render(<QuotaBanner />);
    expect(screen.getByRole('status').textContent).toMatch(/quota used up.*midnight Pacific/);
  });
  it('connection banner only shows while reconnecting', () => {
    const { rerender } = render(<ConnectionBanner status="open" />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<ConnectionBanner status="reconnecting" />);
    expect(screen.getByRole('status').textContent).toMatch(/Reconnecting/);
  });
});

describe('typed hc client', () => {
  it('reaches /v1/health with the bearer header, typed from the API app', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      seen.push({ url: req.url, auth: req.headers.get('authorization') });
      return Response.json({ status: 'ok' });
    });
    const api = createApi('http://api.test', () => 'tok', fetcher as unknown as typeof fetch);
    // These property accesses are type-checked against the API's chained routes.
    expect([typeof api.v1.batches.sample.$post, typeof api.v1.batches[':id'].$get]).toEqual([
      'function',
      'function',
    ]);
    const res = await api.v1.health.$get();
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(seen[0]).toEqual({ url: 'http://api.test/v1/health', auth: 'Bearer tok' });
  });
});
