import { LimitsConfig } from '@concord/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import limitsDefault from '../config/limits.default.json';
import { app } from '../src/app';
import { consume, loadLimits } from '../src/limits';
import { openDb } from './helpers/d1';
import { CI, type Fakes, fakePdf, makeEnv } from './helpers/env';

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
  for (const table of ['request_counters', 'documents', 'batches', 'blobs']) {
    await t.d1.prepare(`DELETE FROM ${table}`).run();
  }
  f = await makeEnv(t.d1);
});
afterEach(() => vi.useRealTimers());

const loadSample = () =>
  app.request(
    '/v1/samples',
    {
      method: 'PUT',
      body: fakePdf(300, 1),
      headers: { authorization: `Bearer ${CI}`, 'x-sample-key': 'c_1/a.pdf' },
    },
    f.env,
  );
const sample = (ip = '203.0.113.7') =>
  app.request('/v1/batches/sample', { method: 'POST', headers: { 'cf-connecting-ip': ip } }, f.env);
const counter = async (scope: string) =>
  (
    await t.d1
      .prepare('SELECT SUM(count) AS n FROM request_counters WHERE scope = ?1')
      .bind(scope)
      .first<{ n: number | null }>()
  )?.n ?? 0;

describe('consume', () => {
  it('allows exactly `cap` calls in one bucket, then refuses without raising the count', async () => {
    const results: boolean[] = [];
    for (let i = 0; i < 5; i++) results.push(await consume(t.d1, 's', 'b', 3, 1000 + i));
    expect(results).toEqual([true, true, true, false, false]);
    expect(await counter('s')).toBe(3);
  });

  it('never lets parallel callers take more than `cap` slots', async () => {
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) => consume(t.d1, 'par', 'b', 10, i)),
    );
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(await counter('par')).toBe(10);
  });

  it('keeps scopes and buckets apart', async () => {
    expect(await consume(t.d1, 'a', 'b1', 1, 1)).toBe(true);
    expect(await consume(t.d1, 'a', 'b1', 1, 1)).toBe(false);
    expect(await consume(t.d1, 'a', 'b2', 1, 1)).toBe(true);
    expect(await consume(t.d1, 'other', 'b1', 1, 1)).toBe(true);
  });
});

describe('config:limits', () => {
  it('the committed default matches the schema', () => {
    expect(LimitsConfig.parse(limitsDefault).sample).toEqual({
      perIpPerMinute: 10,
      batchesPerDay: 32,
      internalBatchesPerDay: 10,
    });
  });

  it('reads KV when valid, and falls back to the default when missing or damaged', async () => {
    const kv = (v: string | null) => ({ get: async () => v }) as unknown as KVNamespace;
    const good = { version: 1, sample: { perIpPerMinute: 2, batchesPerDay: 3 } };
    expect((await loadLimits(kv(JSON.stringify(good)))).sample.batchesPerDay).toBe(3);
    for (const bad of [
      null,
      'not json',
      '{}',
      JSON.stringify({ ...good, sample: { perIpPerMinute: 0, batchesPerDay: 1 } }),
    ]) {
      expect((await loadLimits(kv(bad))).sample.batchesPerDay).toBe(32);
    }
  });
});

describe('POST /v1/batches/sample limits', () => {
  it('counts a call that ends in "no samples loaded" (the limiter runs before the handler)', async () => {
    const res = await sample();
    expect(res.status).toBe(409);
    expect(await counter('sample:ip:203.0.113.7')).toBe(1);
    expect(await counter('sample:day')).toBe(0); // no batch, so no daily slot used
  });

  it('refuses the 11th call from one IP in a minute with 429, and serves other IPs', async () => {
    await loadSample();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T10:00:05Z'));
    f = await makeEnv(t.d1, {
      limits: { version: 1, sample: { perIpPerMinute: 10, batchesPerDay: 100 } },
    });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await sample()).status);
    expect(statuses.slice(0, 10).every((s) => s === 202)).toBe(true);
    expect(statuses[10]).toBe(429);
    const limited = await sample();
    expect(limited.headers.get('content-type')).toContain('application/problem+json');
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(await limited.json()).toMatchObject({ code: 'RATE_LIMITED', scope: 'ip' });
    expect((await sample('198.51.100.1')).status).toBe(202);
    // The next minute starts a new window.
    vi.setSystemTime(new Date('2026-12-18T10:01:00Z'));
    expect((await sample()).status).toBe(202);
  });

  it('caps sample batches per UTC day across every IP, and starts a new day at UTC midnight (where the Cloudflare daily limits reset)', async () => {
    await loadSample();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T10:00:00Z'));
    f = await makeEnv(t.d1, {
      limits: { version: 1, sample: { perIpPerMinute: 100, batchesPerDay: 3 } },
    });
    for (let i = 0; i < 3; i++) expect((await sample(`192.0.2.${i}`)).status).toBe(202);
    const over = await sample('192.0.2.99');
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ code: 'RATE_LIMITED', scope: 'daily' });
    expect(f.workflowsCreated).toHaveLength(3);
    const batches = await t.d1.prepare('SELECT COUNT(*) AS n FROM batches').first<{ n: number }>();
    expect(batches?.n).toBe(3);
    // 23:59 UTC on the 18th: still the same day, even though it is past Pacific midnight.
    vi.setSystemTime(new Date('2026-12-18T23:59:00Z'));
    expect((await sample('192.0.2.50')).status).toBe(429);
    vi.setSystemTime(new Date('2026-12-19T00:00:00Z'));
    expect((await sample('192.0.2.50')).status).toBe(202);
  });

  it('does not use a daily slot when the per-IP limit refuses the call', async () => {
    await loadSample();
    // The limit counts per UTC minute: freeze the clock so the two calls cannot straddle a minute.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T10:00:05Z'));
    f = await makeEnv(t.d1, {
      limits: { version: 1, sample: { perIpPerMinute: 1, batchesPerDay: 5 } },
    });
    expect((await sample()).status).toBe(202);
    expect((await sample()).status).toBe(429);
    expect(await counter('sample:day')).toBe(1);
  });
});
