import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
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

describe('GET /v1/eval-runs', () => {
  it('lists newest first, filters by split, and needs a user token', async () => {
    await post(body({ gitSha: 'first' }));
    await new Promise((r) => setTimeout(r, 5));
    await post(body({ gitSha: 'second', split: 'test' }));
    expect((await get('', null)).status).toBe(401);
    const all = await json(await get(''));
    expect(all.items.map((x: { gitSha: string }) => x.gitSha)).toEqual(['second', 'first']);
    const dev = await json(await get('?split=dev'));
    expect(dev.items.map((x: { gitSha: string }) => x.gitSha)).toEqual(['first']);
    expect((await get('?split=x')).status).toBe(400);
    expect((await get('/ev_nope')).status).toBe(404);
  });
});
