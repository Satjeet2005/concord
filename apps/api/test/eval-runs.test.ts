import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { backfillSql, buildHeadlineRuns } from '../src/evals/backfill';
import { openDb } from './helpers/d1';
import { CI, type Fakes, makeEnv, TOKENS } from './helpers/env';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
let f: Fakes;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});
beforeEach(async () => {
  await t.d1.prepare('DELETE FROM eval_case_results').run();
  await t.d1.prepare('DELETE FROM eval_runs').run();
  await t.d1.prepare('DELETE FROM request_counters').run();
  f = await makeEnv(t.d1);
});

const passing = {
  false_approval_rate: 0,
  exception_recall: 0.97,
  min_recall_by_code: 0.9,
  exception_precision: 0.9,
  field_accuracy: 0.98,
  grounded_rate: 1,
  line_match_f1: 0.96,
  route_accuracy: 0.99,
};
const body = (over: Record<string, unknown> = {}) => ({
  gitSha: 'abc1234',
  split: 'dev',
  promptVersion: 'extract.invoice@v4',
  metrics: passing,
  recallByCode: { NO_PO: 1, PRICE_VARIANCE: 0.9 },
  precisionByCode: { NO_PO: 0.95, PRICE_VARIANCE: null },
  cases: [
    {
      caseId: 'c_0001__invoice_1.pdf',
      invoiceId: 'inv_1',
      expected: { status: 'exception', codes: ['NO_PO'] },
      actual: { status: 'exception', codes: ['NO_PO'] },
      passed: true,
    },
    {
      caseId: 'c_0002__invoice_1.pdf',
      invoiceId: 'inv_2',
      expected: { status: 'ready', codes: [] },
      actual: { status: 'exception', codes: ['NO_PO'], failureStage: 'match' },
      passed: false,
    },
  ],
  ...over,
});
const post = (b: unknown, token: string | null = CI) =>
  app.request(
    '/v1/eval-runs',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(b),
    },
    f.env,
  );
const get = (path: string, token: string | null = TOKENS.clerk) =>
  app.request(
    `/v1/eval-runs${path}`,
    { headers: token ? { authorization: `Bearer ${token}` } : {} },
    f.env,
  );
// biome-ignore lint/suspicious/noExplicitAny: test helper over untyped JSON
const json = async (r: Response): Promise<any> => r.json();

describe('POST /v1/eval-runs', () => {
  it('needs the CI token, not a user token', async () => {
    expect((await post(body(), null)).status).toBe(401);
    expect((await post(body(), TOKENS.cfo)).status).toBe(401);
  });

  it('stores a run, recomputes the gates and fills in the configured models', async () => {
    const r = await post(body());
    expect(r.status).toBe(201);
    const { id, gatesPassed } = await json(r);
    expect(gatesPassed).toBe(true);
    const d = await json(await get(`/${id}`));
    expect(d).toMatchObject({
      id,
      gitSha: 'abc1234',
      split: 'dev',
      promptVersion: 'extract.invoice@v4',
      gatesPassed: true,
      cases: 2,
      passedCases: 1,
    });
    expect(d.models.length).toBeGreaterThan(0);
    const far = d.metrics.find((m: { name: string }) => m.name === 'false_approval_rate');
    expect(far).toMatchObject({ value: 0, gate: { op: '<=', bound: 0 }, passed: true });
    expect(d.metrics.find((m: { name: string }) => m.name === 'route_accuracy')).toMatchObject({
      gate: null,
      passed: null,
    });
    expect(d.byCode).toEqual([
      { code: 'NO_PO', recall: 1, precision: 0.95 },
      { code: 'PRICE_VARIANCE', recall: 0.9, precision: null },
    ]);
    expect(d.caseResults[1]).toMatchObject({
      caseId: 'c_0002__invoice_1.pdf',
      passed: false,
      failureStage: 'match',
    });
    expect(d.caseResults[0].failureStage).toBeNull();
  });

  it('a failed gate, or a gated metric that was not reported, fails the run', async () => {
    const bad = await json(
      await post(body({ metrics: { ...passing, false_approval_rate: 0.01 } })),
    );
    expect(bad.gatesPassed).toBe(false);
    const { grounded_rate: _, ...rest } = passing;
    const missing = await json(await post(body({ metrics: rest })));
    expect(missing.gatesPassed).toBe(false);
    const boundary = await json(
      await post(body({ metrics: { ...passing, exception_recall: 0.95 } })),
    );
    expect(boundary.gatesPassed).toBe(true);
  });

  it('rejects a malformed report and a repeated caseId', async () => {
    expect((await post({ nope: 1 })).status).toBe(400);
    expect((await post(body({ split: 'train' }))).status).toBe(400);
    const dup = body();
    dup.cases = [dup.cases[0] as never, dup.cases[0] as never];
    expect((await post(dup)).status).toBe(400);
  });
});

const repo = join(import.meta.dirname, '../../..');
const runs = () => buildHeadlineRuns((p) => readFileSync(join(repo, p), 'utf8'));
async function backfill() {
  for (const sql of backfillSql(runs())) await t.d1.prepare(sql).run();
}
type Item = { id: string; kind: string; heldOut: boolean; label: string; note: string | null };

describe('GET /v1/eval-runs is public and read-only (decision 0049)', () => {
  it('needs no token, and lists the four headline runs, held-out first', async () => {
    await backfill();
    const r = await get('', null);
    expect(r.status).toBe(200);
    const items = (await json(r)).items as Item[];
    expect(items.map((x) => x.kind)).toEqual([
      'held-out',
      'post-fix-rescore',
      'held-out-retired',
      'dev-baseline',
    ]);
    expect(items.map((x) => x.heldOut)).toEqual([true, false, true, false]);
    expect(items[0]).toMatchObject({ label: 'Held-out test split (T-26b)' });
    expect(items[1]?.label).toBe('Post-fix re-score: not held-out');
    expect(items[1]?.note).toMatch(/not a held-out result/);
    expect(items[2]?.label).toMatch(/failed; split retired/);
    expect(items[3]?.label).toBe('Dev split (tuning set)');
  });

  it('leaves a CI pull-request run out of the list, and marks it ci-pr', async () => {
    await backfill();
    const { id } = await json(await post(body({ gitSha: 'pr1fail' })));
    const items = (await json(await get('', null))).items as Item[];
    expect(items).toHaveLength(4);
    expect(items.some((x) => x.id === id)).toBe(false);
    expect(await json(await get(`/${id}`, null))).toMatchObject({
      kind: 'ci-pr',
      heldOut: false,
      label: 'CI run pr1fail (dev split)',
      note: null,
    });
  });

  it('shows the figures the committed reports state', async () => {
    await backfill();
    const metric = (
      d: { metrics: { name: string; value: number | null; passed: boolean | null }[] },
      n: string,
    ) => d.metrics.find((m) => m.name === n);
    const t26b = await json(await get('/ev_t26b_heldout', null));
    expect(t26b).toMatchObject({
      gitSha: '7c5eb43',
      split: 'test',
      cases: 109,
      gatesPassed: false,
      kind: 'held-out',
    });
    expect(metric(t26b, 'false_approval_rate')).toMatchObject({ value: 0, passed: true });
    expect(metric(t26b, 'min_recall_by_code')).toMatchObject({ passed: false });
    expect(metric(t26b, 'min_recall_by_code')?.value).toBeCloseTo(0.833, 3);
    expect(metric(t26b, 'exception_recall')?.value).toBeCloseTo(0.988, 3);
    expect(
      t26b.byCode.find((c: { code: string }) => c.code === 'GST_RATE_INVALID').recall,
    ).toBeCloseTo(5 / 6, 6);
    expect(t26b.caseResults).toHaveLength(109);
    const post = await json(await get('/ev_t26b_postfix', null));
    expect(post).toMatchObject({ gatesPassed: true, heldOut: false, gitSha: '9337b9e' });
    expect(metric(post, 'min_recall_by_code')?.value).toBe(1);
    const t26 = await json(await get('/ev_t26_test', null));
    expect(t26).toMatchObject({ gatesPassed: false, cases: 107, gitSha: '95480a3' });
    expect(metric(t26, 'false_approval_rate')?.value).toBeCloseTo(1 / 49, 6);
    expect(metric(t26, 'exception_recall')?.value).toBeCloseTo(0.94, 2);
    expect(metric(t26, 'field_accuracy')?.value).toBeCloseTo(0.931, 3);
    const dev = await json(await get('/ev_dev_baseline', null));
    expect(dev).toMatchObject({ gatesPassed: true, cases: 160, split: 'dev' });
    expect(metric(dev, 'exception_recall')?.value).toBe(1);
  });

  it('the backfill can be applied twice without changing anything', async () => {
    await backfill();
    await backfill();
    const n = await t.d1.prepare('SELECT count(*) AS n FROM eval_runs').first<{ n: number }>();
    const c = await t.d1
      .prepare('SELECT count(*) AS n FROM eval_case_results')
      .first<{ n: number }>();
    expect([n?.n, c?.n]).toEqual([4, 218]);
  });

  it('is limited per IP', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 29, 12, 0, 30) });
    try {
      f = await makeEnv(t.d1, {
        limits: {
          version: 1,
          sample: { perIpPerMinute: 10, batchesPerDay: 40 },
          visitor: { perTokenPerMinute: 2, askPerDay: 10 },
        },
      });
      expect((await get('', null)).status).toBe(200);
      expect((await get('', null)).status).toBe(200);
      const over = await get('', null);
      expect(over.status).toBe(429);
      expect((await json(over)).scope).toBe('ip');
    } finally {
      vi.useRealTimers();
    }
  });

  it('filters by split and answers 404 for an unknown run', async () => {
    await backfill();
    const dev = (await json(await get('?split=dev', null))).items as Item[];
    expect(dev.map((x) => x.kind)).toEqual(['dev-baseline']);
    expect((await get('?split=x', null)).status).toBe(400);
    expect((await get('/ev_nope', null)).status).toBe(404);
  });

  it('cannot be written without the CI token', async () => {
    expect((await post(body(), null)).status).toBe(401);
    expect(
      (await app.request('/v1/eval-runs/ev_x', { method: 'DELETE' }, f.env)).status,
    ).toBeGreaterThanOrEqual(404);
  });
});
