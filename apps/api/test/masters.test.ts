import { type MastersCounts, MastersImport } from '@concord/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import type { Env } from '../src/env';
import { hashBankAccount } from '../src/security';
import grnsJson from './fixtures/masters-sample/grns.json';
import manifest from './fixtures/masters-sample/manifest.json';
import posJson from './fixtures/masters-sample/purchase_orders.json';
import vendorsJson from './fixtures/masters-sample/vendors.json';
import { openDb } from './helpers/d1';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
let env: Env;
const TOKEN = 'ci-token-for-tests';
const PEPPER = 'pepper-for-tests';

beforeAll(async () => {
  t = await openDb();
  env = {
    DB: t.d1,
    CONFIG: {} as KVNamespace,
    BATCH_AGENT: {} as unknown as Env['BATCH_AGENT'],
    AI_GATEWAY_ID: 'x',
    AI: {} as Ai,
    POLICY_INDEX: {} as VectorizeIndex,
    HASH_PEPPER: PEPPER,
    CI_TOKEN: TOKEN,
    RECONCILE: {} as Workflow,
  };
});
afterAll(async () => {
  await t?.dispose();
});
beforeEach(async () => {
  // Children first, so the foreign keys stay happy.
  for (const table of ['grn_lines', 'grns', 'po_lines', 'purchase_orders', 'vendors']) {
    await t.d1.prepare(`DELETE FROM ${table}`).run();
  }
});

const sample = MastersImport.parse({
  vendors: vendorsJson,
  purchase_orders: posJson,
  grns: grnsJson,
});
const lineCount = (rows: Array<{ lines: unknown[] }>) =>
  rows.reduce((n, r) => n + r.lines.length, 0);

const post = (body: unknown, token: string | null = TOKEN) =>
  app.request(
    '/v1/masters/import',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    },
    env,
  );
const counts = async (): Promise<MastersCounts> =>
  (
    await app.request('/v1/masters/counts', { headers: { authorization: `Bearer ${TOKEN}` } }, env)
  ).json() as Promise<MastersCounts>;

describe('POST /v1/masters/import', () => {
  it('loads a split, and the row counts match manifest.json', async () => {
    const res = await post({ vendors: vendorsJson, purchase_orders: posJson, grns: grnsJson });
    expect(res.status).toBe(200);
    const expected = {
      vendors: manifest.counts.vendors,
      purchaseOrders: manifest.counts.purchase_orders,
      poLines: lineCount(posJson),
      grns: manifest.counts.grns,
      grnLines: lineCount(grnsJson),
    };
    expect(await res.json()).toEqual(expected); // rows written by this request
    expect(await counts()).toEqual(expected); // rows now in the database
    expect(expected.poLines).toBeGreaterThan(expected.purchaseOrders); // lines really loaded
  });

  it('is idempotent: importing again changes no counts, and updates changed values', async () => {
    await post(sample);
    const before = await counts();
    const changed = structuredClone(sample);
    const po = changed.purchase_orders[0];
    if (!po) throw new Error('fixture has no PO');
    po.total_paise += 100;
    expect((await post(changed)).status).toBe(200);
    expect(await counts()).toEqual(before);
    const row = await t.d1
      .prepare('SELECT total_paise FROM purchase_orders WHERE id = ?1')
      .bind(po.id)
      .first<{ total_paise: number }>();
    expect(row?.total_paise).toBe(po.total_paise);
  });

  it('accepts the split in several requests, parents first, and ends with the same counts', async () => {
    const half = Math.floor(sample.purchase_orders.length / 2);
    const first = sample.purchase_orders.slice(0, half);
    const second = sample.purchase_orders.slice(half);
    const ids = (pos: typeof first) => new Set(pos.map((p) => p.id));
    expect((await post({ vendors: sample.vendors })).status).toBe(200);
    expect(
      (
        await post({
          purchase_orders: first,
          grns: sample.grns.filter((g) => ids(first).has(g.po_id)),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await post({
          purchase_orders: second,
          grns: sample.grns.filter((g) => ids(second).has(g.po_id)),
        })
      ).status,
    ).toBe(200);
    expect(await counts()).toEqual({
      vendors: manifest.counts.vendors,
      purchaseOrders: manifest.counts.purchase_orders,
      poLines: lineCount(posJson),
      grns: manifest.counts.grns,
      grnLines: lineCount(grnsJson),
    });
  });

  it('stores a peppered hash of the bank account and never the number itself', async () => {
    await post({ vendors: sample.vendors });
    const v = sample.vendors[0];
    if (!v) throw new Error('fixture has no vendor');
    const row = await t.d1
      .prepare('SELECT * FROM vendors WHERE id = ?1')
      .bind(v.id)
      .first<Record<string, unknown>>();
    const expected = await hashBankAccount(PEPPER, v.bank_account);
    expect(row?.bank_account_hash).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashBankAccount('another-pepper', v.bank_account)).not.toBe(expected);
    for (const value of Object.values(row ?? {})) expect(String(value)).not.toBe(v.bank_account);
    const all = await t.d1.prepare('SELECT * FROM vendors').all();
    expect(JSON.stringify(all.results)).not.toContain(v.bank_account);
  });

  it('rejects a missing or wrong token with 401 and writes nothing', async () => {
    const none = await post(sample, null);
    expect(none.status).toBe(401);
    expect(none.headers.get('content-type')).toContain('application/problem+json');
    expect(await none.json()).toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      title: expect.any(String),
    });
    expect((await post(sample, 'wrong')).status).toBe(401);
    expect((await post(sample, '')).status).toBe(401);
    expect((await app.request('/v1/masters/counts', {}, env)).status).toBe(401);
    expect((await counts()).vendors).toBe(0);
  });

  it('rejects a body that is not the masters format with 400 and the failing paths', async () => {
    const bad = structuredClone(sample);
    const line = bad.purchase_orders[0]?.lines[0];
    if (!line) throw new Error('fixture has no line');
    (line as { unit_price_paise: number }).unit_price_paise = 12.5; // a float is never money
    const res = await post(bad);
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    const body = (await res.json()) as {
      status: number;
      code: string;
      errors: Array<{ path: string }>;
    };
    expect(body.status).toBe(400);
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.errors.some((d) => d.path.includes('unit_price_paise'))).toBe(true);
    expect((await post('not an object')).status).toBe(400);
    expect((await counts()).purchaseOrders).toBe(0);
  });

  it('refuses a GRN whose PO is not there with 409 and writes none of the request', async () => {
    const orphan = sample.grns[0];
    if (!orphan) throw new Error('fixture has no GRN');
    const res = await post({ vendors: sample.vendors, grns: [orphan] });
    expect(res.status).toBe(409);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    expect(((await res.json()) as { code: string }).code).toBe('INVALID_STATE');
    expect((await counts()).vendors).toBe(0); // the whole batch rolled back
  });

  it('refuses an import that needs more statements than one request may run, with 413', async () => {
    const po = sample.purchase_orders[0];
    if (!po) throw new Error('fixture has no PO');
    const lines = Array.from({ length: 400 }, (_, i) => ({
      ...(po.lines[0] as (typeof po.lines)[number]),
      id: `bulk_${i}`,
      line_no: i + 1,
    }));
    const res = await post({ vendors: sample.vendors, purchase_orders: [{ ...po, lines }] });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { code: string }).code).toBe('PAYLOAD_TOO_LARGE');
    expect((await counts()).vendors).toBe(0);
  });

  it('an empty body imports nothing and succeeds', async () => {
    const res = await post({});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      vendors: 0,
      purchaseOrders: 0,
      poLines: 0,
      grns: 0,
      grnLines: 0,
    });
  });
});
