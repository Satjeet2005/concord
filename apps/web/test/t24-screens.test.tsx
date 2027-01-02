import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../app/components/shell/AppShell';
import { ToastProvider } from '../app/components/ui/Toast';
import { AskPanel } from '../app/features/ask/AskPanel';
import { EvalsPage } from '../app/features/evals/EvalsPage';
import { ImpactPage } from '../app/features/impact/ImpactPage';
import { readAskStream } from '../app/lib/askStream';
import { SessionProvider } from '../app/lib/session';
import { axeViolations } from './axe';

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
function renderAt(el: React.ReactElement) {
  const router = createMemoryRouter(
    [
      { path: '/x', element: <main>{el}</main> },
      { path: '/queue/:id', element: <h1>detail page</h1> },
    ],
    { initialEntries: ['/x'] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
afterEach(() => vi.unstubAllGlobals());

const sse = (...parts: unknown[]) =>
  new Response(parts.map((p) => `data: ${JSON.stringify(p)}\n\n`).join('') + 'data: [DONE]\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });

describe('Ask', () => {
  it('parses text deltas and the citations part', async () => {
    const res = sse(
      { type: 'text-delta', id: '1', delta: 'Two ' },
      { type: 'text-delta', id: '1', delta: 'invoices.' },
      { type: 'data-citations', data: { verified: true, links: [] } },
    );
    const out = [];
    for await (const e of readAskStream(res)) out.push(e.type);
    expect(out).toEqual(['text', 'text', 'citations']);
  });

  it('offers example questions; a chip asks that question, and none is a drafting request', async () => {
    let body = '';
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      body = String(init?.body);
      return sse(
        { type: 'text-delta', id: '1', delta: 'Nothing on hold.' },
        { type: 'data-citations', data: { verified: true, links: [] } },
      );
    });
    renderAt(<AskPanel />);
    const chips = screen.getAllByRole('button').filter((b) => /\?$/.test(b.textContent ?? ''));
    expect(chips.length).toBeGreaterThanOrEqual(2);
    for (const c of chips) expect(c.textContent).not.toMatch(/draft/i);
    fireEvent.click(chips[0] as HTMLElement);
    await screen.findByText('Nothing on hold.');
    expect(JSON.parse(body)).toEqual({ question: chips[0]?.textContent });
  });

  it('streams a verified answer with citation chips that open the invoice', async () => {
    let body = '';
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      body = String(init?.body);
      return sse(
        { type: 'text-delta', id: '1', delta: 'Acme has 2 open exceptions.' },
        {
          type: 'data-citations',
          data: {
            verified: true,
            links: [
              {
                resultId: 'r1',
                kind: 'invoice',
                id: 'inv_abcdef12',
                href: '/v1/invoices/inv_abcdef12',
              },
              { resultId: 'r1', kind: 'vendor', id: 'ven_1', href: null },
            ],
          },
        },
      );
    });
    renderAt(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Acme?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText('Acme has 2 open exceptions.');
    await screen.findByText(/Verified against the ledger/);
    expect(JSON.parse(body)).toEqual({ question: 'Acme?' });
    fireEvent.click(screen.getByRole('button', { name: 'invoice/abcdef12' }));
    await screen.findByRole('heading', { name: 'detail page' });
  });

  it('shows the fixed fallback as sent, marked not verified, with no chips', async () => {
    const fallback =
      'I could not verify an answer to that from the ledger, so I will not state figures.';
    vi.stubGlobal('fetch', async () =>
      sse(
        { type: 'text-delta', id: '1', delta: fallback },
        {
          type: 'data-citations',
          data: {
            verified: false,
            links: [{ resultId: 'r', kind: 'invoice', id: 'x', href: null }],
          },
        },
      ),
    );
    renderAt(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Total?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText(fallback);
    await screen.findByText('Not verified');
    expect(screen.queryByRole('button', { name: /invoice\// })).toBeNull();
  });

  it('says so on a 429', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json(
        {
          type: 'about:blank',
          title: 'Rate limited',
          status: 429,
          code: 'RATE_LIMITED',
          detail: 'slow down',
        },
        { status: 429, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    renderAt(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toMatch(/Too many questions/);
  });

  it('opens from the shell button', async () => {
    const router = createMemoryRouter(
      [{ path: '/', element: <AppShell />, children: [{ index: true, element: <p>home</p> }] }],
      { initialEntries: ['/'] },
    );
    render(
      <ToastProvider>
        <SessionProvider baseUrl="http://api.test" storage={mem()}>
          <RouterProvider router={router} />
        </SessionProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ask Concord' }));
    await screen.findByLabelText('Your question');
  });
});

const summary = {
  window: { batchId: null, from: null, to: null, invoices: 40 },
  touchless: { count: 22, rate: 0.55 },
  exceptionsByCode: [{ code: 'PRICE_VARIANCE', count: 7 }],
  amountAtRiskCaughtPaise: 12345600,
  cost: {
    llmCalls: 120,
    inputTokens: 100000,
    outputTokens: 20000,
    billedMicroUsd: 0,
    paidEquivMicroUsd: 1500000,
    billedPerInvoiceUsd: 0,
    paidEquivPerInvoiceUsd: 0.0375,
  },
  latencyMs: { p50: 4200, p95: 9000, samples: 22 },
};

describe('Impact', () => {
  it('shows the server numbers without recomputing them', async () => {
    vi.stubGlobal('fetch', async () => Response.json(summary));
    renderAt(<ImpactPage />);
    await screen.findByText('55.0% touchless');
    expect(screen.getByText('22 of 40 invoices needed no person.')).toBeTruthy();
    expect(screen.getByText('4.2 s')).toBeTruthy();
    expect(screen.getByText('Price variance')).toBeTruthy();
    expect(await axeViolations()).toEqual([]);
  });
  it('says when the window is empty and when the API fails', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ ...summary, window: { ...summary.window, invoices: 0 } }),
    );
    const { unmount } = renderAt(<ImpactPage />);
    await screen.findByText('No invoices in this window');
    unmount();
    vi.stubGlobal('fetch', async () => new Response('x', { status: 500 }));
    renderAt(<ImpactPage />);
    await screen.findByText('Metrics are not available');
  });
});

const run = {
  id: 'run_1',
  gitSha: 'abcdef0123',
  split: 'dev',
  promptVersion: 'extract.invoice@v3',
  models: ['gemini'],
  createdAt: 1_700_000_000_000,
  gatesPassed: false,
  cases: 10,
  passedCases: 9,
  kind: 'held-out',
  heldOut: true,
  label: 'Held-out test split (T-26b)',
  note: null,
  metrics: [
    {
      name: 'exception_recall',
      label: 'Exception recall',
      value: 0.9,
      gate: { op: '>=', bound: 0.95 },
      passed: false,
    },
    { name: 'route_accuracy', label: 'Route accuracy', value: 0.97, gate: null, passed: null },
  ],
  byCode: [{ code: 'PRICE_VARIANCE', recall: 1, precision: 0.8 }],
  caseResults: [
    {
      caseId: 'c_0007',
      invoiceId: null,
      expected: { status: 'exception', codes: ['PRICE_VARIANCE'] },
      actual: { status: 'ready', codes: [] },
      passed: false,
      failureStage: 'match',
    },
  ],
};

describe('Evals', () => {
  it('lists gates with pass/fail, per-code scores and the failed cases', async () => {
    vi.stubGlobal('fetch', async (u: string) =>
      new URL(u).pathname === '/v1/eval-runs'
        ? Response.json({ items: [run] })
        : Response.json(run),
    );
    renderAt(<EvalsPage />);
    await screen.findByText('9 of 10 cases pass');
    expect(screen.getByText('A gate failed')).toBeTruthy();
    expect(screen.getByText('Exception recall')).toBeTruthy();
    expect(screen.getByText('>= 95.0%')).toBeTruthy();
    expect(screen.getByText('reports only')).toBeTruthy();
    expect(screen.getByText('c_0007')).toBeTruthy();
    await waitFor(async () => expect(await axeViolations()).toEqual([]));
  });
  it('says when there are no runs', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ items: [] }));
    renderAt(<EvalsPage />);
    await screen.findByText('No eval runs yet');
  });
});
