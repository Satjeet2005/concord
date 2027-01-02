import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { EvalsPage } from '../app/features/evals/EvalsPage';
import { SessionProvider } from '../app/lib/session';
import { axeViolations } from './axe';

/** Evals (public, by kind) and Impact (a visitor's own batch, else the sample button). Mocked fetch. */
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
function mount(el: React.ReactElement, storage = mem()) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <main>{el}</main> },
      { path: '/live', element: <h1>live page</h1> },
    ],
    { initialEntries: ['/'] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={storage}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const metric = (
  name: string,
  label: string,
  value: number | null,
  gate: { op: '<=' | '>='; bound: number } | null,
) => ({
  name,
  label,
  value,
  gate,
  passed:
    value === null || gate === null
      ? null
      : gate.op === '>='
        ? value >= gate.bound
        : value <= gate.bound,
});
const base = {
  gitSha: '0123456789abcdef',
  split: 'test' as const,
  promptVersion: 'extract.invoice@v3',
  models: ['gemini-3.5-flash-lite'],
  createdAt: 1_700_000_000_000,
};
const heldOut = {
  ...base,
  id: 'ev_t26b_heldout',
  kind: 'held-out' as const,
  heldOut: true,
  label: 'Held-out test split (T-26b)',
  note: 'Frozen code, fresh seed.',
  gatesPassed: false,
  cases: 200,
  passedCases: 196,
  metrics: [
    metric('exception_recall', 'Exception recall', 0.97, { op: '>=', bound: 0.95 }),
    metric('min_recall_by_code', 'Lowest recall of any code', 0.83, { op: '>=', bound: 0.85 }),
    metric('line_match_f1', 'Line-match F1', 0.96, { op: '>=', bound: 0.95 }),
    metric('route_accuracy', 'Route accuracy', 0.98, null),
  ],
  byCode: [{ code: 'PRICE_VARIANCE', recall: 1, precision: 0.9 }],
  caseResults: [
    {
      caseId: 'c_0023',
      invoiceId: null,
      expected: { status: 'exception', codes: ['GST_RATE_INVALID'] },
      actual: { status: 'ready', codes: [] },
      passed: false,
      failureStage: 'match',
    },
  ],
};
const retired = {
  ...base,
  id: 'ev_t26_test',
  kind: 'held-out-retired' as const,
  heldOut: false,
  label: 'Test split (T-26), retired',
  note: 'One false approval in 49 problem invoices; the split was read while fixing, so it is retired.',
  gatesPassed: false,
  cases: 200,
  passedCases: 190,
  models: ['not recorded'],
  metrics: [
    metric('false_approval_rate', 'False approval rate', 0.0204, { op: '<=', bound: 0 }),
    metric('line_match_f1', 'Line-match F1', null, { op: '>=', bound: 0.95 }),
  ],
  byCode: [],
  caseResults: [],
};
const rescore = {
  ...base,
  id: 'ev_t26b_postfix',
  kind: 'post-fix-rescore' as const,
  heldOut: false,
  label: 'Post-fix re-score of T-26b',
  note: 'NOT held-out: re-scored after the fix.',
  gatesPassed: true,
  cases: 200,
  passedCases: 200,
  metrics: [metric('exception_recall', 'Exception recall', 1, { op: '>=', bound: 0.95 })],
  byCode: [{ code: 'GST_RATE_INVALID', recall: 1, precision: 1 }],
  caseResults: [],
};
const dev = {
  ...base,
  id: 'ev_dev_baseline',
  split: 'dev' as const,
  kind: 'dev-baseline' as const,
  heldOut: false,
  label: 'Dev baseline',
  note: 'The split the rules were built on.',
  gatesPassed: true,
  cases: 160,
  passedCases: 160,
  models: ['not recorded'],
  metrics: [
    metric('exception_recall', 'Exception recall', 1, { op: '>=', bound: 0.95 }),
    metric('line_match_f1', 'Line-match F1', null, { op: '>=', bound: 0.95 }),
  ],
  byCode: [],
  caseResults: [],
};
const asItem = ({ metrics: _m, byCode: _b, caseResults: _c, ...r }: typeof heldOut) => r;

let auth: (string | null)[] = [];
function serve(all: unknown[]) {
  auth = [];
  vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
    auth.push(new Headers(init?.headers).get('authorization'));
    const path = new URL(u).pathname;
    if (path === '/v1/eval-runs')
      return Response.json({ items: all.map((r) => asItem(r as typeof heldOut)) });
    const hit = all.find((r) => `/v1/eval-runs/${(r as { id: string }).id}` === path);
    return hit ? Response.json(hit) : new Response('no', { status: 404 });
  });
}

describe('Evals', () => {
  // The API sorts the list, but the page must not depend on it: the held-out run is last here.
  const shuffled = [dev, rescore, retired, heldOut];

  it('headlines the run whose kind is held-out, whatever its list position', async () => {
    serve(shuffled);
    mount(<EvalsPage />);
    const h = await screen.findByRole('heading', { level: 2 });
    expect(h.textContent).toBe('Held-out test split (T-26b)');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
  });

  it('shows the other runs under their own API labels and notes, in reading order, with a kind tag', async () => {
    serve(shuffled);
    mount(<EvalsPage />);
    await screen.findByRole('heading', { level: 2 });
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 3 }).length).toBeGreaterThan(2),
    );
    const rows = screen
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
      .filter((t) =>
        ['Test split (T-26), retired', 'Post-fix re-score of T-26b', 'Dev baseline'].includes(
          t ?? '',
        ),
      );
    expect(rows).toEqual([
      'Test split (T-26), retired',
      'Post-fix re-score of T-26b',
      'Dev baseline',
    ]);
    expect(screen.getByText('Retired')).toBeTruthy();
    expect(screen.getByText('NOT held-out')).toBeTruthy();
    expect(screen.getByText('Tuning set')).toBeTruthy();
    expect(screen.getByText('Held-out')).toBeTruthy();
    expect(screen.getByText(/the split was read while fixing, so it is retired/)).toBeTruthy();
    expect(screen.queryByText(/0123456/)).toBeNull();
  });

  it('shows failed gates plainly, on the headline and on the retired run', async () => {
    serve(shuffled);
    mount(<EvalsPage />);
    await screen.findByText('Test split (T-26), retired');
    expect(screen.getAllByText('A gate failed')).toHaveLength(2);
    expect(screen.getAllByText('Fail').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('All gates pass')).toHaveLength(2);
  });

  it('says "not recorded for this run" for a null metric, empty per-code and empty cases, never zeros', async () => {
    serve([heldOut, retired, dev]);
    mount(<EvalsPage />);
    const card = (await screen.findByText('Dev baseline')).closest(
      '[class*="space-y-5"]',
    ) as HTMLElement;
    expect(card).not.toBeNull();
    expect(within(card).getByText('not recorded for this run')).toBeTruthy();
    expect(
      within(card).getByText('Per-code recall and precision are not recorded for this run.'),
    ).toBeTruthy();
    expect(
      within(card).getByText('Case-by-case results are not recorded for this run.'),
    ).toBeTruthy();
    expect(within(card).queryByText('0.0%')).toBeNull();
    expect(within(card).queryByText('Every case passed.')).toBeNull();
    // The headline has real per-code and case data and none of that wording.
    const head = screen
      .getByText('Held-out test split (T-26b)')
      .closest('[class*="space-y-5"]') as HTMLElement;
    expect(within(head).queryByText(/not recorded for this run/)).toBeNull();
    expect(within(head).getByText('c_0023')).toBeTruthy();
  });

  it('shows models "not recorded" as it came', async () => {
    serve([heldOut, dev]);
    mount(<EvalsPage />);
    await screen.findByText('Dev baseline');
    expect(screen.getAllByText(/dev split · prompt extract.invoice@v3 · not recorded/).length).toBe(
      1,
    );
  });

  it('without a held-out run says so and still shows the rest', async () => {
    serve([retired, dev]);
    mount(<EvalsPage />);
    await screen.findByText('No held-out run is recorded');
    expect(await screen.findByText('Dev baseline')).toBeTruthy();
  });

  it('leaves CI pull-request runs out', async () => {
    serve([heldOut, { ...dev, id: 'ev_pr', kind: 'ci-pr', label: 'PR #1 run' }]);
    mount(<EvalsPage />);
    await screen.findByText('Held-out test split (T-26b)');
    expect(screen.queryByText('PR #1 run')).toBeNull();
  });

  it('sends no bearer token, even with a visitor token stored', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_USE_API', '1');
    const batch = await import('../app/lib/batch');
    batch.setCurrentBatchId('bat_s');
    batch.setVisitorToken('bat_s', 'vis_abc');
    const { SessionProvider: SP } = await import('../app/lib/session');
    const { EvalsPage: EP } = await import('../app/features/evals/EvalsPage');
    const { ToastProvider: TP } = await import('../app/components/ui/Toast');
    serve([heldOut]);
    const router = createMemoryRouter([{ path: '/', element: <EP /> }]);
    render(
      <TP>
        <SP baseUrl="http://api.test" storage={mem()}>
          <RouterProvider router={router} />
        </SP>
      </TP>,
    );
    await screen.findByText('Held-out test split (T-26b)');
    expect(auth.length).toBeGreaterThan(0);
    expect(auth.every((a) => a === null)).toBe(true);
  });

  it('has no axe violations with all four runs', async () => {
    serve(shuffled);
    mount(<EvalsPage />);
    await screen.findByText('Dev baseline');
    await waitFor(async () => expect(await axeViolations()).toEqual([]));
  });
});

const summary = {
  window: { batchId: 'bat_s', from: null, to: null, invoices: 14 },
  touchless: { count: 6, rate: 0.4286 },
  exceptionsByCode: [{ code: 'PRICE_VARIANCE', count: 3 }],
  amountAtRiskCaughtPaise: 4022520,
  cost: {
    llmCalls: 49,
    inputTokens: 1000,
    outputTokens: 200,
    billedMicroUsd: 0,
    paidEquivMicroUsd: 15000,
    billedPerInvoiceUsd: 0,
    paidEquivPerInvoiceUsd: 0.001,
  },
  latencyMs: { p50: 4200, p95: 9000, samples: 6 },
};

describe('Impact', () => {
  async function impact(opts: { storage?: Storage; batch?: boolean; token?: boolean }) {
    vi.resetModules();
    vi.stubEnv('VITE_USE_API', '1');
    sessionStorage.clear();
    const batch = await import('../app/lib/batch');
    if (opts.batch) batch.setCurrentBatchId('bat_s');
    if (opts.token) batch.setVisitorToken('bat_s', 'vis_abc');
    const calls: { url: string; auth: string | null; role: string | null }[] = [];
    vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      calls.push({ url: u, auth: h.get('authorization'), role: h.get('x-concord-role') });
      if (new URL(u).pathname === '/v1/batches/sample')
        return Response.json({ batchId: 'bat_s', visitorToken: 'vis_abc' }, { status: 202 });
      return Response.json(summary);
    });
    const { SessionProvider: SP } = await import('../app/lib/session');
    const { ImpactPage } = await import('../app/features/impact/ImpactPage');
    const { BatchGate } = await import('../app/features/batch/ForeignBatch');
    const { ToastProvider: TP } = await import('../app/components/ui/Toast');
    const router = createMemoryRouter([
      {
        path: '/',
        element: (
          <BatchGate>
            <ImpactPage />
          </BatchGate>
        ),
      },
      { path: '/live', element: <h1>live page</h1> },
    ]);
    render(
      <TP>
        <SP baseUrl="http://api.test" storage={opts.storage ?? mem()}>
          <RouterProvider router={router} />
        </SP>
      </TP>,
    );
    return calls;
  }

  it('a visitor with a batch sees that batch, asked with the visitor token', async () => {
    const calls = await impact({ batch: true, token: true });
    await screen.findByText('42.9% touchless');
    expect(screen.getByText(/Batch · /)).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/v1/metrics/summary?batchId=bat_s');
    expect(calls[0]?.auth).toBe('Bearer vis_abc');
    expect(calls[0]?.role).toBe('manager');
  });

  it('a visitor with no batch gets the sample button and no request for figures', async () => {
    const calls = await impact({});
    const btn = await screen.findByRole('button', { name: 'Run the sample batch' });
    expect(screen.queryByText(/touchless/)).toBeNull();
    expect(calls).toHaveLength(0);
    fireEvent.click(btn);
    await screen.findByRole('heading', { name: 'live page' });
    // The first request is the sample; once the batch is stored Impact may read it before Live opens.
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/v1/batches/sample');
  });

  it('a visitor on a batch of another session gets the foreign-batch page, not figures', async () => {
    const calls = await impact({ batch: true });
    await screen.findByText('This sample batch belongs to another session');
    expect(calls).toHaveLength(0);
  });

  it('an admin with no batch keeps the all-batches figures', async () => {
    const calls = await impact({ storage: mem({ 'concord.admin': '1' }) });
    await act(async () => {});
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.url).not.toContain('batchId');
  });
});
