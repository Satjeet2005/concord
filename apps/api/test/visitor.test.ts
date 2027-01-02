import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { visitorMaySocket } from '../src/auth';
import { QuotaExhaustedError } from '../src/llm';
import { setAskDeps } from '../src/routes/ask';
import { setEventPublisher } from '../src/routes/invoices';
import { sha256Hex } from '../src/security';
import { openDb } from './helpers/d1';
import { CI, type Fakes, fakePdf, makeEnv, TOKENS } from './helpers/env';

/** Decision 0048: the token `POST /v1/batches/sample` returns, bound to that one sample batch. */
type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
let f: Fakes;
beforeAll(async () => {
  t = await openDb();
  setEventPublisher(async () => {});
});
afterAll(async () => {
  await t?.dispose();
});

const run = (sql: string, ...args: unknown[]) =>
  t.d1
    .prepare(sql)
    .bind(...args)
    .run();

async function boot(limits?: unknown) {
  for (const tb of [
    'llm_calls',
    'decisions',
    'field_extractions',
    'exceptions',
    'invoices',
    'documents',
    'batches',
    'blobs',
    'request_counters',
  ]) {
    await run(`DELETE FROM ${tb}`);
  }
  f = await makeEnv(t.d1, limits ? { limits } : {});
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

const req = (path: string, token: string | null, init: RequestInit = {}, role?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (role) headers.set('x-concord-role', role);
  return app.request(path, { ...init, headers }, f.env);
};
const json = { 'content-type': 'application/json' };

async function visit() {
  const res = await app.request('/v1/batches/sample', { method: 'POST' }, f.env);
  expect(res.status).toBe(202);
  return (await res.json()) as { batchId: string; visitorToken: string };
}
/** An invoice in `batchId`, ready, ₹50,000, needing a manager. */
async function invoice(id: string, batchId: string) {
  await run(
    `INSERT INTO documents (id, batch_id, filename, kind, blob_key, created_at) VALUES (?1, ?2, 'a.pdf', 'invoice', 'samples/c_0001/invoice_1.pdf', 1)`,
    `doc_${id}`,
    batchId,
  );
  await run(
    `INSERT INTO invoices (id, batch_id, doc_id, status, total_paise, required_role, created_at, updated_at) VALUES (?1, ?2, ?3, 'ready', 5000000, 'manager', 1, 1)`,
    id,
    batchId,
    `doc_${id}`,
  );
}
const approve = { action: 'approve', reviewMs: 1000, expectedStatus: 'ready' };

beforeEach(() => boot());

describe('POST /v1/batches/sample timing', () => {
  it('reports where its time went in Server-Timing', async () => {
    const res = await app.request('/v1/batches/sample', { method: 'POST' }, f.env);
    const h = res.headers.get('server-timing') ?? '';
    for (const name of [
      'samples',
      'cap',
      'batch_insert',
      'docs_insert',
      'start',
      'token',
      'total',
    ]) {
      expect(h).toMatch(new RegExp(`${name};dur=\\d+`));
    }
  });
});

describe('POST /v1/batches/sample hands back a visitor token', () => {
  it('returns it, and KV holds only its hash', async () => {
    const { visitorToken } = await visit();
    expect(visitorToken).toMatch(/^vis_[A-Za-z0-9_-]{20,}$/);
    expect(f.kv.map.has(`auth:token:${await sha256Hex(visitorToken)}`)).toBe(true);
    expect([...f.kv.map.values()].some((v) => v.includes(visitorToken))).toBe(false);
  });
});

describe('a visitor token reads only its own batch', () => {
  it('reads the batch, its invoice list, an invoice and its PDF', async () => {
    const a = await visit();
    await invoice('inv_a', a.batchId);
    expect((await req(`/v1/batches/${a.batchId}`, a.visitorToken)).status).toBe(200);
    const list = await req(`/v1/batches/${a.batchId}/invoices`, a.visitorToken);
    expect(list.status).toBe(200);
    expect((await req('/v1/invoices/inv_a', a.visitorToken)).status).toBe(200);
    expect((await req('/v1/documents/doc_inv_a/pdf', a.visitorToken)).status).toBe(200);
  });

  it('gets 404 for another sample batch, its invoice and its PDF', async () => {
    const a = await visit();
    const b = await visit();
    await invoice('inv_b', b.batchId);
    expect((await req(`/v1/batches/${b.batchId}`, a.visitorToken)).status).toBe(404);
    expect((await req(`/v1/batches/${b.batchId}/invoices`, a.visitorToken)).status).toBe(404);
    expect((await req('/v1/invoices/inv_b', a.visitorToken)).status).toBe(404);
    expect((await req('/v1/documents/doc_inv_b/pdf', a.visitorToken)).status).toBe(404);
    expect(
      (
        await req(
          '/v1/invoices/inv_b/decision',
          a.visitorToken,
          { method: 'POST', headers: json, body: JSON.stringify(approve) },
          'manager',
        )
      ).status,
    ).toBe(404);
  });

  it('gets 404 for an upload batch and its invoice', async () => {
    const a = await visit();
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('up1','upload','done',1)",
    );
    await invoice('inv_up', 'up1');
    expect((await req('/v1/batches/up1', a.visitorToken)).status).toBe(404);
    expect((await req('/v1/invoices/inv_up', a.visitorToken)).status).toBe(404);
    expect(
      (
        await req(
          '/v1/invoices/inv_up/decision',
          a.visitorToken,
          { method: 'POST', headers: json, body: JSON.stringify(approve) },
          'cfo',
        )
      ).status,
    ).toBe(404);
  });

  it('is turned away from every route that is not listed for visitors', async () => {
    const { visitorToken: v } = await visit();
    const post = { method: 'POST', headers: json, body: '{}' };
    expect((await req('/v1/batches', v, post)).status).toBe(403);
    expect((await req('/v1/batches/x/start', v, post)).status).toBe(403);
    expect((await req('/v1/invoices/inv_a/reprocess', v, post)).status).toBe(403);
    expect(
      (await req('/v1/invoices/inv_a/fields/total', v, { ...post, method: 'PATCH' })).status,
    ).toBe(403);
    expect((await req('/v1/grns', v, post)).status).toBe(403);
    expect((await req('/v1/masters/import', v, post)).status).toBe(401);
  });

  it('has no token, a made-up token, or an expired token: 401', async () => {
    const a = await visit();
    expect((await req(`/v1/batches/${a.batchId}`, null)).status).toBe(401);
    expect((await req(`/v1/batches/${a.batchId}`, 'vis_madeup')).status).toBe(401);
    f.kv.advance(24 * 3600 * 1000 + 1000);
    expect((await req(`/v1/batches/${a.batchId}`, a.visitorToken)).status).toBe(401);
  });

  it('stops working when its batch is not a sample batch', async () => {
    const a = await visit();
    await run("UPDATE batches SET source = 'upload' WHERE id = ?1", a.batchId);
    expect((await req(`/v1/batches/${a.batchId}`, a.visitorToken)).status).toBe(401);
  });
});

describe('GET /v1/metrics/summary for a visitor (decision 0049)', () => {
  const figures = async (token: string, q = '') => {
    const r = await req(`/v1/metrics/summary${q}`, token);
    expect(r.status).toBe(200);
    return (await r.json()) as { window: { batchId: string | null; invoices: number } };
  };

  it('is forced to its own batch, whether it names no batch, another batch or an upload batch', async () => {
    const a = await visit();
    const b = await visit();
    await invoice('inv_a1', a.batchId);
    await invoice('inv_b1', b.batchId);
    await invoice('inv_b2', b.batchId);
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('up1','upload','done',1)",
    );
    await invoice('inv_up', 'up1');
    for (const q of [
      '',
      `?batchId=${b.batchId}`,
      '?batchId=up1',
      '?from=2020-01-01&to=2030-01-01',
      `?batchId=${a.batchId}`,
    ]) {
      expect(await figures(a.visitorToken, q)).toMatchObject({
        window: { batchId: a.batchId, invoices: 1 },
      });
    }
    expect(await figures(b.visitorToken, `?batchId=${a.batchId}`)).toMatchObject({
      window: { batchId: b.batchId, invoices: 2 },
    });
  });

  it("counts only its own batch's model calls", async () => {
    const a = await visit();
    const b = await visit();
    await invoice('inv_a1', a.batchId);
    await run(
      "INSERT INTO llm_calls (id, batch_id, purpose, model, input_tokens, output_tokens, cost_micro_usd, paid_equiv_micro_usd, created_at) VALUES ('la','" +
        a.batchId +
        "','extract','m',100,10,0,400,1), ('lb','" +
        b.batchId +
        "','extract','m',100,10,0,900,1)",
    );
    const body = (await (await req('/v1/metrics/summary', a.visitorToken)).json()) as {
      cost: { llmCalls: number; paidEquivMicroUsd: number };
    };
    expect(body.cost).toMatchObject({ llmCalls: 1, paidEquivMicroUsd: 400 });
  });

  it('has no token or an expired token: 401', async () => {
    const a = await visit();
    expect((await req('/v1/metrics/summary', null)).status).toBe(401);
    f.kv.advance(24 * 3600 * 1000 + 1000);
    expect((await req('/v1/metrics/summary', a.visitorToken)).status).toBe(401);
  });

  it("keeps a normal token's behaviour: any batch, or all of them", async () => {
    const a = await visit();
    const b = await visit();
    await invoice('inv_a1', a.batchId);
    await invoice('inv_b1', b.batchId);
    const asClerk = async (q: string) =>
      (await (await req(`/v1/metrics/summary${q}`, TOKENS.clerk)).json()) as {
        window: { batchId: string | null; invoices: number };
      };
    expect((await asClerk(`?batchId=${b.batchId}`)).window).toMatchObject({
      batchId: b.batchId,
      invoices: 1,
    });
    expect((await asClerk('')).window).toMatchObject({ batchId: null, invoices: 2 });
  });
});

describe('a visitor decides as the role it names', () => {
  const decide = (token: string, role?: string, id = 'inv_a') =>
    req(
      `/v1/invoices/${id}/decision`,
      token,
      { method: 'POST', headers: json, body: JSON.stringify(approve) },
      role,
    );

  it('is a clerk by default, and core still refuses a clerk', async () => {
    const a = await visit();
    await invoice('inv_a', a.batchId);
    const r = await decide(a.visitorToken);
    expect(r.status).toBe(403);
    expect(((await r.json()) as { code: string }).code).toBe('FORBIDDEN_ROLE');
  });

  it('can act as manager, and the decision is recorded for that role', async () => {
    const a = await visit();
    await invoice('inv_a', a.batchId);
    expect((await decide(a.visitorToken, 'manager')).status).toBe(200);
    const d = await t.d1
      .prepare("SELECT actor_id FROM decisions WHERE invoice_id = 'inv_a'")
      .first<{ actor_id: string }>();
    expect(d?.actor_id).toBe('visitor-manager');
  });

  it('rejects an unknown role', async () => {
    const a = await visit();
    await invoice('inv_a', a.batchId);
    expect((await decide(a.visitorToken, 'admin')).status).toBe(400);
  });

  it('is ignored for a normal token: the header cannot raise a clerk to cfo', async () => {
    const a = await visit();
    await invoice('inv_a', a.batchId);
    expect((await decide(TOKENS.clerk, 'cfo')).status).toBe(403);
  });
});

describe('the agent socket', () => {
  it('accepts a visitor token for its own sample batch only', async () => {
    const a = await visit();
    const b = await visit();
    const user = { userId: 'visitor', role: 'clerk' as const, batchId: a.batchId };
    expect(await visitorMaySocket(f.env, user, `/agents/batch-agent/${a.batchId}`)).toBe(true);
    expect(await visitorMaySocket(f.env, user, `/agents/batch-agent/${b.batchId}`)).toBe(false);
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('up1','upload','done',1)",
    );
    expect(await visitorMaySocket(f.env, user, '/agents/batch-agent/up1')).toBe(false);
    await run("UPDATE batches SET source = 'upload' WHERE id = ?1", a.batchId);
    expect(await visitorMaySocket(f.env, user, `/agents/batch-agent/${a.batchId}`)).toBe(false);
  });
});

describe('limits', () => {
  it('limits requests per token, not per IP', async () => {
    // The limit counts per UTC minute: freeze the clock so the calls cannot straddle a minute boundary.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 29, 12, 0, 30) });
    try {
      await boot({
        version: 1,
        sample: { perIpPerMinute: 10, batchesPerDay: 40 },
        visitor: { perTokenPerMinute: 3, askPerDay: 10 },
      });
      const a = await visit();
      const b = await visit();
      for (let i = 0; i < 3; i++)
        expect((await req(`/v1/batches/${a.batchId}`, a.visitorToken)).status).toBe(200);
      const over = await req(`/v1/batches/${a.batchId}`, a.visitorToken);
      expect(over.status).toBe(429);
      expect(((await over.json()) as { scope: string }).scope).toBe('token');
      expect((await req(`/v1/batches/${b.batchId}`, b.visitorToken)).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds Ask to a small daily cap across all visitors, with a clear message', async () => {
    await boot({
      version: 1,
      sample: { perIpPerMinute: 10, batchesPerDay: 40 },
      visitor: { perTokenPerMinute: 100, askPerDay: 2 },
    });
    let reached = 0;
    setAskDeps(async () => {
      reached++;
      throw new QuotaExhaustedError('test');
    });
    const a = await visit();
    const b = await visit();
    const ask = (token: string, body: object = { question: 'How many?' }) =>
      req('/v1/ask', token, { method: 'POST', headers: json, body: JSON.stringify(body) });
    expect((await ask(a.visitorToken)).status).toBe(429); // reached the model path
    expect((await ask(b.visitorToken)).status).toBe(429);
    expect(reached).toBe(2);
    const capped = await ask(a.visitorToken);
    expect(capped.status).toBe(429);
    const body = (await capped.json()) as { detail: string; scope: string };
    expect(body.detail).toMatch(/Ask's daily demo limit is reached/);
    expect(body.scope).toBe('visitor-daily');
    expect(reached).toBe(2); // refused before any model work
    // A normal signed-in user is not counted against the visitor cap.
    expect(
      (
        await req('/v1/ask', TOKENS.clerk, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ question: 'x' }),
        })
      ).status,
    ).toBe(429);
    expect(reached).toBe(3);
  });

  it('keeps a visitor Ask to its own batch', async () => {
    const a = await visit();
    const b = await visit();
    setAskDeps(async () => {
      throw new Error('must not run');
    });
    const r = await req('/v1/ask', a.visitorToken, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ question: 'x', batchId: b.batchId }),
    });
    expect(r.status).toBe(404);
  });
});

describe('InvoiceListItem.supplierName', () => {
  const put = (inv: string, value: string | null, version: string) =>
    run(
      `INSERT INTO field_extractions (id, invoice_id, line_no, field, value_raw, prompt_version) VALUES (?1, ?2, 0, 'supplierName', ?3, ?4)`,
      `fx_${inv}_${version}`,
      inv,
      value,
      version,
    );
  it('is the printed name beside the master vendor name; a fix wins; null with no row', async () => {
    const a = await visit();
    for (const id of ['i1', 'i2', 'i3']) await invoice(id, a.batchId);
    await run("UPDATE invoices SET prompt_version = 'v2'");
    await run(
      "INSERT INTO vendors (id, name, gstin, state_code) VALUES ('ven_1','Choudhury Distributors Ltd','29AQNCC5472A1ZO','29')",
    );
    await run("UPDATE invoices SET vendor_id = 'ven_1' WHERE id = 'i1'");
    await put('i1', 'Choudhury Distribs', 'v2');
    await put('i1', 'Old Name', 'v1'); // an older prompt version is not read
    await put('i2', 'Printed Name', 'v2');
    await put('i2', 'Fixed By Person', 'manual');
    const res = await req(`/v1/batches/${a.batchId}/invoices`, a.visitorToken);
    const items = (
      (await res.json()) as {
        items: Array<{ id: string; vendorName: string | null; supplierName: string | null }>;
      }
    ).items;
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(by.i1).toMatchObject({
      vendorName: 'Choudhury Distributors Ltd',
      supplierName: 'Choudhury Distribs',
    });
    expect(by.i2?.supplierName).toBe('Fixed By Person');
    expect(by.i3?.supplierName).toBeNull();
  });
});
