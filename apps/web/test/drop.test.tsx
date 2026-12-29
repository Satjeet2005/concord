import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { DropPage } from '../app/features/drop/DropPage';
import { SessionProvider } from '../app/lib/session';
import { axeViolations } from './axe';

class FakeXhr {
  static all: FakeXhr[] = [];
  /** Decides the answer for a file name. */
  static answer: (name: string) => { status: number; body: unknown } = () => ({
    status: 201,
    body: { docId: 'doc_1', deduped: false },
  });
  method = '';
  url = '';
  headers: Record<string, string> = {};
  status = 0;
  statusText = '';
  responseText = '';
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  file: File | null = null;
  constructor() {
    FakeXhr.all.push(this);
  }
  open(m: string, u: string) {
    this.method = m;
    this.url = u;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k.toLowerCase()] = v;
  }
  abort() {
    this.onabort?.();
  }
  send(f: File) {
    this.file = f;
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }
  finish() {
    const a = FakeXhr.answer(this.file?.name ?? '');
    this.status = a.status;
    this.responseText = JSON.stringify(a.body);
    this.onload?.();
  }
}

const calls: { url: string; method: string }[] = [];
function stubFetch(over: Record<string, () => Response> = {}) {
  vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
    const path = new URL(u).pathname;
    calls.push({ url: path, method: init?.method ?? 'GET' });
    const hit = Object.entries(over).find(([k]) => path.endsWith(k));
    if (hit) return hit[1]();
    if (path === '/v1/batches') return Response.json({ batchId: 'bat_1' }, { status: 201 });
    if (path.endsWith('/start'))
      return Response.json({ batchId: 'bat_1', workflowId: 'wf_1' }, { status: 202 });
    return new Response('{}', { status: 404 });
  });
}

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
function renderDrop() {
  const router = createMemoryRouter(
    [
      {
        path: '/drop',
        element: (
          <main>
            <DropPage />
          </main>
        ),
      },
      { path: '/live', element: <h1>live page</h1> },
    ],
    { initialEntries: ['/drop'] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
const pdf = (name: string, size = 1000) =>
  new File([new Uint8Array(size)], name, { type: 'application/pdf' });
const pick = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText('Choose PDF files'), { target: { files } });

beforeEach(() => {
  FakeXhr.all = [];
  FakeXhr.answer = () => ({ status: 201, body: { docId: 'doc_1', deduped: false } });
  calls.length = 0;
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  stubFetch();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const waitXhr = (n: number) => waitFor(() => expect(FakeXhr.all.length).toBeGreaterThanOrEqual(n));

describe('Drop', () => {
  it('creates one batch, uploads each file with its name and token, and shows progress', async () => {
    renderDrop();
    pick(pdf('a.pdf'), pdf('b.pdf'));
    await waitXhr(2);
    expect(calls.filter((c) => c.url === '/v1/batches' && c.method === 'POST')).toHaveLength(1);
    const [a, b] = FakeXhr.all as [FakeXhr, FakeXhr];
    expect(a.method).toBe('PUT');
    expect(a.url).toBe('http://api.test/v1/batches/bat_1/files');
    expect(a.headers['content-type']).toBe('application/pdf');
    expect(a.headers['x-filename']).toBe('a.pdf');
    expect(a.headers.authorization).toBe('Bearer t');
    act(() => a.progress(500, 1000));
    expect((screen.getByLabelText('Uploading a.pdf') as HTMLProgressElement).value).toBe(50);
    expect(screen.getByText('50%')).toBeTruthy();
    act(() => a.finish());
    act(() => b.finish());
    await screen.findByText('2 of 2 uploaded');
    expect((screen.getByRole('button', { name: 'Start run' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('Start run starts the batch, remembers it and goes to Live', async () => {
    renderDrop();
    pick(pdf('a.pdf'));
    await waitXhr(1);
    act(() => (FakeXhr.all[0] as FakeXhr).finish());
    await screen.findByText('1 of 1 uploaded');
    fireEvent.click(screen.getByRole('button', { name: 'Start run' }));
    await screen.findByRole('heading', { name: 'live page' });
    expect(calls.some((c) => c.url === '/v1/batches/bat_1/start' && c.method === 'POST')).toBe(
      true,
    );
    expect(sessionStorage.getItem('concord.batchId')).toBe('bat_1');
  });

  it('a 413 stays in the list with its reason and no retry; the other file still uploads', async () => {
    FakeXhr.answer = (name) =>
      name === 'big.pdf'
        ? {
            status: 413,
            body: {
              type: 'x',
              title: 'Too large',
              status: 413,
              code: 'PAYLOAD_TOO_LARGE',
              detail: 'File is 2,000,000 bytes',
            },
          }
        : { status: 201, body: { docId: 'doc_2', deduped: false } };
    renderDrop();
    pick(pdf('big.pdf'), pdf('ok.pdf'));
    await waitXhr(2);
    for (const x of FakeXhr.all) act(() => x.finish());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Over the 1\.9 MB limit/);
    expect(screen.queryByRole('button', { name: 'Retry big.pdf' })).toBeNull();
    await screen.findByText('1 of 2 uploaded');
    expect((screen.getByRole('button', { name: 'Start run' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('a server error offers Retry, and a retry succeeds', async () => {
    let n = 0;
    FakeXhr.answer = () =>
      n++ === 0
        ? { status: 500, body: { code: 'INTERNAL', title: 'x', type: 'x', status: 500 } }
        : { status: 201, body: { docId: 'd', deduped: true } };
    renderDrop();
    pick(pdf('a.pdf'));
    await waitXhr(1);
    act(() => (FakeXhr.all[0] as FakeXhr).finish());
    fireEvent.click(await screen.findByRole('button', { name: 'Retry a.pdf' }));
    await waitXhr(2);
    act(() => (FakeXhr.all[1] as FakeXhr).finish());
    await screen.findByText('1 of 1 uploaded');
    expect(screen.getByText(/already in this batch/)).toBeTruthy();
  });

  it('rejects a file that is not a PDF without sending it', async () => {
    renderDrop();
    pick(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not a PDF.');
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("shows the server's sentence when the sample batch is rate limited", async () => {
    stubFetch({
      '/v1/batches/sample': () =>
        Response.json(
          {
            type: 'x',
            title: 'Rate limited',
            status: 429,
            code: 'RATE_LIMITED',
            detail: 'The sample batch has reached its daily limit; try again tomorrow.',
          },
          { status: 429 },
        ),
    });
    renderDrop();
    fireEvent.click(screen.getByRole('button', { name: 'Load sample batch' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /daily limit; try again tomorrow/,
    );
    expect(screen.queryByRole('heading', { name: 'live page' })).toBeNull();
  });

  it('the sample batch goes straight to Live and remembers the batch', async () => {
    stubFetch({
      '/v1/batches/sample': () =>
        Response.json({ batchId: 'bat_s', visitorToken: 'vis_test' }, { status: 202 }),
    });
    renderDrop();
    fireEvent.click(screen.getByRole('button', { name: 'Load sample batch' }));
    await screen.findByRole('heading', { name: 'live page' });
    expect(sessionStorage.getItem('concord.batchId')).toBe('bat_s');
  });

  it('has no axe violations, empty and with files', async () => {
    renderDrop();
    expect(await axeViolations()).toEqual([]);
    pick(pdf('a.pdf'));
    await waitXhr(1);
    await screen.findByText('0 of 1 uploaded');
    expect(await axeViolations()).toEqual([]);
  });
});
