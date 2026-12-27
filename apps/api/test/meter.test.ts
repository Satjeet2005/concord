import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { meterD1, meterFetch, meterService, SubrequestMeter } from '../src/pipeline/meter';
import { openDb } from './helpers/d1';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

describe('SubrequestMeter', () => {
  it('counts each D1 execution once (prepare and bind are free), a batch once, and fetch as external', async () => {
    const m = new SubrequestMeter();
    const db = meterD1(t.d1, m);
    await db.prepare('SELECT 1 AS x').first();
    await db.prepare('SELECT ?1 AS x').bind(2).all();
    await db.batch([db.prepare('SELECT 1'), db.prepare('SELECT 2')]);
    expect(m.service).toBe(3);
    const f = meterFetch(m, (async () => new Response('x')) as typeof fetch);
    await f('http://x');
    expect(m.external).toBe(1);
  });

  it('counts every method call on a service binding and reports laps', async () => {
    const m = new SubrequestMeter();
    const kv = meterService({ get: async () => 'v', put: async () => {}, name: 'kv' }, m);
    await kv.get();
    await kv.put();
    expect(kv.name).toBe('kv');
    expect(m.lap()).toEqual({ external: 0, service: 2 });
    await kv.get();
    expect(m.lap()).toEqual({ external: 0, service: 1 });
  });
});
