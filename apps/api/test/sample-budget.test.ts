import { LimitsConfig } from '@concord/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import limitsDefault from '../config/limits.default.json';
import { app } from '../src/app';
import { MAX_SAMPLE_BATCHES_PER_DAY, overBudget } from '../src/sample-budget';
import { openDb } from './helpers/d1';
import { CI, type Fakes, fakePdf, makeEnv, TOKENS } from './helpers/env';

/** Decision 0052: the CI token draws on its own daily sample budget; the public cap is not touched. */
type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
let f: Fakes;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});
afterEach(() => vi.useRealTimers());

const counter = async (scope: string) =>
  (
    await t.d1
      .prepare('SELECT SUM(count) AS n FROM request_counters WHERE scope = ?1')
      .bind(scope)
      .first<{ n: number | null }>()
  )?.n ?? 0;

async function boot(sample: { batchesPerDay: number; internalBatchesPerDay: number }) {
  for (const tb of ['documents', 'batches', 'blobs', 'request_counters']) {
    await t.d1.prepare(`DELETE FROM ${tb}`).run();
  }
  // A frozen mid-minute clock: the per-IP limit counts per UTC minute.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 2, 12, 0, 30) });
  f = await makeEnv(t.d1, { limits: { version: 1, sample: { perIpPerMinute: 100, ...sample } } });
  await app.request(
    '/v1/samples',
    {
      method: 'PUT',
      body: fakePdf(900, 1),
      headers: { authorization: `Bearer ${CI}`, 'x-sample-key': 'c_0001/invoice_1.pdf' },
    },
    f.env,
  );
}
const post = (token?: string) =>
  app.request(
    '/v1/batches/sample',
    { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} },
    f.env,
  );

describe('the sample POST with the CI token', () => {
  beforeEach(() => boot({ batchesPerDay: 2, internalBatchesPerDay: 3 }));

  it('counts against the internal budget and leaves the public one alone', async () => {
    expect((await post(CI)).status).toBe(202);
    expect((await post(CI)).status).toBe(202);
    expect(await counter('sample:internal:day')).toBe(2);
    expect(await counter('sample:day')).toBe(0);
    // Both public slots are still there.
    expect((await post()).status).toBe(202);
    expect((await post()).status).toBe(202);
    expect((await post()).status).toBe(429);
  });

  it('answers with a visitor token for the new batch, never the CI token', async () => {
    const res = await post(CI);
    expect(res.status).toBe(202);
    const body = (await res.json()) as { batchId: string; visitorToken: string };
    expect(body.visitorToken).toMatch(/^vis_/);
    expect(body.visitorToken).not.toBe(CI);
    const as = (path: string, token: string, init: RequestInit = {}) =>
      app.request(
        path,
        { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } },
        f.env,
      );
    // The visitor token reads its own batch only, and cannot create one: it is not the CI token.
    expect((await as(`/v1/batches/${body.batchId}`, body.visitorToken)).status).toBe(200);
    expect((await as('/v1/batches/bat_other', body.visitorToken)).status).toBe(404);
    expect(
      (await as('/v1/batches', body.visitorToken, { method: 'POST', body: '{}' })).status,
    ).toBe(403);
  });

  it('is refused once its own budget is used, with its own scope, and the public is unaffected', async () => {
    for (let i = 0; i < 3; i++) expect((await post(CI)).status).toBe(202);
    const over = await post(CI);
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ code: 'RATE_LIMITED', scope: 'internal-daily' });
    expect(await counter('sample:day')).toBe(0);
    expect((await post()).status).toBe(202);
  });

  it('a public caller cannot use the internal budget, and using up the public cap leaves it whole', async () => {
    await post();
    await post();
    const refused = await post();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ scope: 'daily' });
    expect(await counter('sample:internal:day')).toBe(0);
    expect((await post(CI)).status).toBe(202);
  });

  it('any other bearer token is just a public call', async () => {
    expect((await post(TOKENS.cfo)).status).toBe(202);
    expect((await post('not-the-ci-token')).status).toBe(202);
    expect(await counter('sample:day')).toBe(2);
    expect(await counter('sample:internal:day')).toBe(0);
  });

  it('a refused internal call starts no batch and takes no public slot', async () => {
    for (let i = 0; i < 4; i++) await post(CI);
    const n = await t.d1.prepare('SELECT COUNT(*) AS n FROM batches').first<{ n: number }>();
    expect(n?.n).toBe(3);
    expect(await counter('sample:day')).toBe(0);
  });
});

describe('the shared write budget (the 60% rule, decision 0052)', () => {
  it('allows 42 batches a day for public and internal together', () => {
    expect(MAX_SAMPLE_BATCHES_PER_DAY).toBe(42);
    expect(overBudget(36, 6)).toBeNull();
    expect(overBudget(37, 6)).toMatch(/over the 42 a day/);
    expect(overBudget(36, 7)).toMatch(/over the 42 a day/);
    expect(overBudget(40, 6)).toMatch(/= 46/);
  });

  it('holds for the committed limits', () => {
    const l = LimitsConfig.parse(limitsDefault);
    expect(l.sample.batchesPerDay).toBe(36);
    expect(l.sample.internalBatchesPerDay).toBe(6);
    expect(overBudget(l.sample.batchesPerDay, l.sample.internalBatchesPerDay)).toBeNull();
  });

  it('an older KV value without the internal field gets the default of 6, which still fits the budget', () => {
    const l = LimitsConfig.parse({ version: 1, sample: { perIpPerMinute: 10, batchesPerDay: 36 } });
    expect(l.sample.internalBatchesPerDay).toBe(6);
    expect(overBudget(l.sample.batchesPerDay, l.sample.internalBatchesPerDay)).toBeNull();
  });
});
