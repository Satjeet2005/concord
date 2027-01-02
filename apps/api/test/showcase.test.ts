import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { setEventPublisher } from '../src/routes/invoices';
import { SHOWCASE_PREFIX, SHOWCASE_READABLE } from '../src/routes/showcase';
import { registerShowcase, SHOWCASE_READ_ONLY } from '../src/showcase';
import { openDb } from './helpers/d1';
import { CI, type Fakes, fakePdf, makeEnv, TOKENS } from './helpers/env';

/** Decision 0054: the showcase batch, read with no token and never written. */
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
const n = async (sql: string) => (await t.d1.prepare(sql).first<{ n: number }>())?.n ?? -1;

const WATCHED = [
  'batches',
  'documents',
  'invoices',
  'invoice_lines',
  'exceptions',
  'decisions',
  'corrections',
  'field_extractions',
  'request_counters',
  'llm_calls',
];
const snapshot = async () => {
  const out: Record<string, number> = {};
  for (const tb of WATCHED.filter((x) => x !== 'request_counters')) {
    out[tb] = await n(`SELECT count(*) AS n FROM ${tb}`);
  }
  out.status = await n("SELECT count(*) AS n FROM invoices WHERE status != 'ready'");
  return out;
};

async function boot(limits?: unknown) {
  for (const tb of [
    'llm_calls',
    'decisions',
    'corrections',
    'field_extractions',
    'exceptions',
    'invoice_lines',
    'invoices',
    'documents',
    'showcase',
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

const req = (path: string, token: string | null = null, init: RequestInit = {}, role?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (role) headers.set('x-concord-role', role);
  return app.request(path, { ...init, headers }, f.env);
};
const json = { 'content-type': 'application/json' };
const approve = { action: 'approve', reviewMs: 1000, expectedStatus: 'ready' };

/** A batch of one ready invoice (₹50,000, needs a manager) with a PDF and an open exception. */
async function batchWith(id: string, kind: 'showcase' | 'sample' | 'upload') {
  // The showcase is an ordinary sample batch; a row in `showcase` is what makes it the showcase.
  const source = kind === 'upload' ? 'upload' : 'sample';
  await run(
    "INSERT INTO batches (id, name, source, status, doc_count, created_at) VALUES (?1, ?2, ?3, 'done', 1, 1000)",
    id,
    `${kind} batch`,
    source,
  );
  if (kind === 'showcase') {
    await run('INSERT INTO showcase (batch_id, created_at) VALUES (?1, 1000)', id);
  }
  await run(
    "INSERT INTO documents (id, batch_id, filename, kind, blob_key, created_at) VALUES (?1, ?2, 'a.pdf', 'invoice', 'samples/c_0001/invoice_1.pdf', 1)",
    `doc_${id}`,
    id,
  );
  await run(
    "INSERT INTO invoices (id, batch_id, doc_id, status, total_paise, required_role, created_at, updated_at) VALUES (?1, ?2, ?3, 'ready', 5000000, 'manager', 1, 1)",
    `inv_${id}`,
    id,
    `doc_${id}`,
  );
  await run(
    "INSERT INTO exceptions (id, invoice_id, code, severity, status, created_at) VALUES (?1, ?2, 'NO_PO', 'review', 'waived', 1)",
    `exc_${id}`,
    `inv_${id}`,
  );
}

beforeEach(() => boot());

describe('reading the showcase with no token', () => {
  it('names the showcase batch, and 404s before one exists', async () => {
    expect((await req('/v1/showcase')).status).toBe(404);
    expect((await req('/v1/showcase/batches/sc')).status).toBe(404);
    await batchWith('sc', 'showcase');
    const res = await req('/v1/showcase');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ batchId: 'sc', status: 'done' });
  });

  it('serves the batch, invoices, invoice detail with exceptions, the PDF and the Impact figures', async () => {
    await batchWith('sc', 'showcase');
    const batch = await req('/v1/showcase/batches/sc');
    expect(batch.status).toBe(200);
    expect(await batch.json()).toMatchObject({ id: 'sc', source: 'sample', status: 'done' });
    const list = await req('/v1/showcase/batches/sc/invoices');
    expect(list.status).toBe(200);
    expect(((await list.json()) as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
      'inv_sc',
    ]);
    const detail = await req('/v1/showcase/invoices/inv_sc');
    expect(detail.status).toBe(200);
    expect(
      ((await detail.json()) as { exceptions: { code: string }[] }).exceptions.map((e) => e.code),
    ).toEqual(['NO_PO']);
    const pdf = await req('/v1/showcase/documents/doc_sc/pdf');
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    // Impact answers for the showcase whatever batch the caller names.
    const impact = await req('/v1/showcase/metrics/summary?batchId=somebody-else');
    expect(impact.status).toBe(200);
    expect(await impact.json()).toMatchObject({ window: { batchId: 'sc', invoices: 1 } });
  });

  it('is limited per IP like the eval routes: 120 a minute, then 429', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 2, 12, 0, 30) });
    try {
      await batchWith('sc', 'showcase');
      const ip = { 'cf-connecting-ip': '203.0.113.9' };
      let last = 200;
      for (let i = 0; i < 120; i++) {
        last = (await req('/v1/showcase', null, { headers: ip })).status;
        expect(last).toBe(200);
      }
      const over = await req('/v1/showcase/batches/sc', null, { headers: ip });
      expect(over.status).toBe(429);
      expect(over.headers.get('retry-after')).toBe('60');
      // Another address is not affected.
      expect(
        (await req('/v1/showcase', null, { headers: { 'cf-connecting-ip': '203.0.113.10' } }))
          .status,
      ).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the showcase is the only batch it reads', () => {
  it('404s a sample batch, an upload batch, and their invoices and PDFs', async () => {
    await batchWith('sc', 'showcase');
    await batchWith('sm', 'sample');
    await batchWith('up', 'upload');
    for (const b of ['sm', 'up']) {
      expect((await req(`/v1/showcase/batches/${b}`)).status).toBe(404);
      expect((await req(`/v1/showcase/batches/${b}/invoices`)).status).toBe(404);
      expect((await req(`/v1/showcase/invoices/inv_${b}`)).status).toBe(404);
      expect((await req(`/v1/showcase/documents/doc_${b}/pdf`)).status).toBe(404);
    }
    // No token still means no access to anything outside /v1/showcase.
    expect((await req('/v1/batches/sc')).status).toBe(401);
    expect((await req('/v1/invoices/inv_sc')).status).toBe(401);
    expect((await req('/v1/documents/doc_sc/pdf')).status).toBe(401);
    expect((await req('/v1/metrics/summary?batchId=sc')).status).toBe(401);
  });

  it('a sample batch stays isolated: its visitor token cannot read the showcase, and the showcase is not in its scope', async () => {
    await batchWith('sc', 'showcase');
    const v = await req('/v1/batches/sample', null, { method: 'POST' });
    const { batchId, visitorToken } = (await v.json()) as { batchId: string; visitorToken: string };
    expect((await req(`/v1/batches/${batchId}`, visitorToken)).status).toBe(200);
    expect((await req('/v1/batches/sc', visitorToken)).status).toBe(404);
    expect((await req('/v1/invoices/inv_sc', visitorToken)).status).toBe(404);
    // The showcase's invoice is unreachable through the showcase mount with a visitor token either:
    // the token is ignored there, the showcase reader is bound to the showcase batch.
    const sc = await req('/v1/showcase/batches/sc', visitorToken);
    expect(sc.status).toBe(200);
    expect((await req(`/v1/showcase/batches/${batchId}`, visitorToken)).status).toBe(404);
  });
});

describe('the showcase is never writable', () => {
  beforeEach(() => batchWith('sc', 'showcase'));

  it('refuses every write and Ask under /v1/showcase, with no row changed', async () => {
    const before = await snapshot();
    const writes: [string, string, unknown?][] = [
      ['POST', '/v1/showcase/invoices/inv_sc/decision', approve],
      ['POST', '/v1/showcase/invoices/inv_sc/reprocess', {}],
      ['PATCH', '/v1/showcase/invoices/inv_sc/fields/invoiceNumber', { value: 'X' }],
      ['POST', '/v1/showcase/ask', { question: 'hello' }],
      ['PUT', '/v1/showcase/batches/sc/files'],
      ['POST', '/v1/showcase/batches/sc/start'],
      ['POST', '/v1/showcase/batches/sample'],
      ['POST', '/v1/showcase/batches', {}],
    ];
    for (const token of [null, TOKENS.cfo, CI]) {
      for (const [method, path, body] of writes) {
        const res = await req(path, token, {
          method,
          headers: json,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        expect(res.status, `${method} ${path}`).toBe(403);
      }
    }
    expect(await snapshot()).toEqual(before);
  });

  it('answers every registered route under /v1/showcase that is not a readable GET with 403 or 404, never a handler', async () => {
    const before = await snapshot();
    const mirrors = app.routes.filter(
      (r) =>
        r.method !== 'ALL' &&
        r.path.startsWith(`${SHOWCASE_PREFIX}/`) &&
        !(
          r.method === 'GET' &&
          SHOWCASE_READABLE.some((re) => re.test(r.path.slice(SHOWCASE_PREFIX.length)))
        ),
    );
    expect(mirrors.length).toBeGreaterThan(5);
    for (const r of mirrors) {
      const path = r.path.replace(/:[A-Za-z]+/g, 'sc');
      const res = await req(path, TOKENS.cfo, {
        method: r.method,
        headers: json,
        ...(r.method === 'GET' || r.method === 'HEAD' ? {} : { body: '{}' }),
      });
      expect([403, 404], `${r.method} ${path}`).toContain(res.status);
      // The guard itself says no, before any handler: a write is 403 "read-only", a GET that is not on
      // the list is 404 "not part of the showcase" (a handler's own 403/404 would read differently).
      const body = (await res.json()) as { detail: string };
      expect(body.detail, `${r.method} ${path}`).toBe(
        r.method === 'GET' || r.method === 'HEAD'
          ? 'That route is not part of the showcase.'
          : SHOWCASE_READ_ONLY,
      );
    }
    expect(await snapshot()).toEqual(before);
  });

  it('404s a GET that is not on the list, with the guard’s own answer, whatever the path', async () => {
    for (const path of [
      '/v1/showcase/batches',
      '/v1/showcase/batches/sc/events',
      '/v1/showcase/batches/sc/invoices/extra',
      '/v1/showcase/invoices',
      '/v1/showcase/invoices/sc/decisions',
      '/v1/showcase/documents/sc',
      '/v1/showcase/metrics',
      '/v1/showcase/eval/runs',
      '/v1/showcase/ask',
      '/v1/showcase/agents/batch-agent/sc',
    ]) {
      const res = await req(path);
      expect(res.status, path).toBe(404);
      expect(((await res.json()) as { detail: string }).detail, path).toBe(
        'That route is not part of the showcase.',
      );
    }
  });

  it('refuses a decision, a reprocess, a field fix, a file and a start on the showcase through the normal routes, whoever asks', async () => {
    const before = await snapshot();
    const v = await req('/v1/batches/sample', null, { method: 'POST' });
    const { visitorToken } = (await v.json()) as { visitorToken: string };
    const after = await snapshot(); // the sample batch itself is a row
    for (const [token, role] of [
      [TOKENS.cfo, undefined],
      [TOKENS.manager, undefined],
      [visitorToken, 'manager'],
    ] as const) {
      const decision = await req(
        '/v1/invoices/inv_sc/decision',
        token,
        { method: 'POST', headers: json, body: JSON.stringify(approve) },
        role,
      );
      expect(decision.status).toBe(403);
    }
    const reprocess = await req('/v1/invoices/inv_sc/reprocess', TOKENS.manager, {
      method: 'POST',
      headers: json,
      body: '{}',
    });
    expect(reprocess.status).toBe(403);
    const fix = await req('/v1/invoices/inv_sc/fields/invoiceNumber', TOKENS.manager, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ value: 'X' }),
    });
    expect(fix.status).toBe(403);
    const file = await req('/v1/batches/sc/files', TOKENS.clerk, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      body: fakePdf(900, 3),
    });
    expect(file.status).toBe(403);
    expect((await req('/v1/batches/sc/start', TOKENS.clerk, { method: 'POST' })).status).toBe(403);
    expect(await n("SELECT count(*) AS n FROM decisions WHERE invoice_id = 'inv_sc'")).toBe(0);
    expect(await snapshot()).toEqual(after);
    expect(after.batches).toBe((before.batches ?? 0) + 1);
    // With no token these stay 401, as everywhere.
    expect(
      (await req('/v1/invoices/inv_sc/decision', null, { method: 'POST', body: '{}' })).status,
    ).toBe(401);
  });

  it('a read changes nothing either', async () => {
    const before = await snapshot();
    for (const p of [
      '/v1/showcase',
      '/v1/showcase/batches/sc',
      '/v1/showcase/batches/sc/invoices',
      '/v1/showcase/invoices/inv_sc',
      '/v1/showcase/documents/doc_sc/pdf',
      '/v1/showcase/metrics/summary',
    ]) {
      expect((await req(p)).status, p).toBe(200);
    }
    expect(await snapshot()).toEqual(before);
  });
});

describe('cleanup never deletes the showcase', () => {
  it('removes old sample batches and leaves an old showcase, with its rows', async () => {
    const { cleanupSamples } = await import('../src/cleanup');
    await batchWith('sc', 'showcase');
    await batchWith('sm', 'sample');
    await run('UPDATE batches SET created_at = 1');
    const r = await cleanupSamples({ DB: t.d1 }, Date.now());
    expect(r.batches).toBe(1);
    expect(await n("SELECT count(*) AS n FROM batches WHERE id = 'sc'")).toBe(1);
    expect(await n("SELECT count(*) AS n FROM invoices WHERE id = 'inv_sc'")).toBe(1);
    expect(await n("SELECT count(*) AS n FROM exceptions WHERE id = 'exc_sc'")).toBe(1);
    expect(await n("SELECT count(*) AS n FROM documents WHERE id = 'doc_sc'")).toBe(1);
    expect(await n("SELECT count(*) AS n FROM batches WHERE id = 'sm'")).toBe(0);
  });
});

describe('creating the showcase (CI token, internal budget)', () => {
  const create = (token: string | null = CI) => req('/v1/showcase', token, { method: 'POST' });

  it('needs the CI token, takes an internal slot and never a public one, and starts the batch', async () => {
    expect((await create(null)).status).toBe(401);
    expect((await create(TOKENS.cfo)).status).toBe(401);
    const res = await create();
    expect(res.status).toBe(202);
    const { batchId } = (await res.json()) as { batchId: string };
    // An ordinary sample batch, listed in `showcase`.
    expect(
      await n(`SELECT count(*) AS n FROM batches WHERE source = 'sample' AND id = '${batchId}'`),
    ).toBe(1);
    expect(await n(`SELECT count(*) AS n FROM showcase WHERE batch_id = '${batchId}'`)).toBe(1);
    const sum = async (scope: string) =>
      await n(`SELECT coalesce(sum(count), 0) AS n FROM request_counters WHERE scope = '${scope}'`);
    expect(await sum('sample:internal:day')).toBe(1);
    expect(await sum('sample:day')).toBe(0);
    // The inline starter gave it its documents.
    expect(await n(`SELECT doc_count AS n FROM batches WHERE id = '${batchId}'`)).toBeGreaterThan(
      0,
    );
    expect(await (await req('/v1/showcase')).json()).toMatchObject({ batchId });
  });

  it('is created once: a second call is 409 with the existing id and takes no slot', async () => {
    const first = (await (await create()).json()) as { batchId: string };
    const again = await create();
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'INVALID_STATE', batchId: first.batchId });
    expect(
      await n(
        "SELECT coalesce(sum(count), 0) AS n FROM request_counters WHERE scope = 'sample:internal:day'",
      ),
    ).toBe(1);
  });

  it('has at most one row in the showcase table, whoever registers and however often', async () => {
    const first = (await (await create()).json()) as { batchId: string };
    expect((await create()).status).toBe(409);
    expect((await create()).status).toBe(409);
    expect(await n('SELECT count(*) AS n FROM showcase')).toBe(1);
    // The write itself refuses a second row (a second caller racing past the check).
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('other','sample','done',1)",
    );
    expect(await registerShowcase(f.env, 'other')).toBe(false);
    expect(await registerShowcase(f.env, first.batchId)).toBe(false);
    expect(await n('SELECT count(*) AS n FROM showcase')).toBe(1);
    expect(await n(`SELECT count(*) AS n FROM showcase WHERE batch_id = '${first.batchId}'`)).toBe(
      1,
    );
    // And the first one registers when the table is empty.
    await run('DELETE FROM showcase');
    expect(await registerShowcase(f.env, 'other')).toBe(true);
    expect(await (await req('/v1/showcase')).json()).toMatchObject({ batchId: 'other' });
  });

  it('the table points at a real batch, once', async () => {
    await expect(
      run("INSERT INTO showcase (batch_id, created_at) VALUES ('nope', 1)"),
    ).rejects.toThrow();
    await batchWith('sc', 'showcase');
    await expect(
      run("INSERT INTO showcase (batch_id, created_at) VALUES ('sc', 2)"),
    ).rejects.toThrow();
  });

  it('is refused when the internal budget is used up, and then leaves no batch', async () => {
    await boot({
      version: 1,
      sample: { perIpPerMinute: 100, batchesPerDay: 5, internalBatchesPerDay: 1 },
    });
    await req('/v1/batches/sample', CI, { method: 'POST' });
    const res = await create();
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ scope: 'internal-daily' });
    expect(await n('SELECT count(*) AS n FROM showcase')).toBe(0);
    expect(await n('SELECT count(*) AS n FROM batches')).toBe(1); // only the internal sample batch that used the slot
  });
});

describe('the daily-cap 429 of the sample POST', () => {
  const NOW = Date.UTC(2027, 0, 2, 20, 30, 0);
  const CAP = {
    version: 1,
    sample: { perIpPerMinute: 100, batchesPerDay: 1, internalBatchesPerDay: 1 },
  };
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
  afterAll(() => vi.useRealTimers());

  it('says when it resets, has a real Retry-After, and names the showcase once there is one', async () => {
    await boot(CAP);
    await req('/v1/batches/sample', null, { method: 'POST' });
    const noShowcase = await req('/v1/batches/sample', null, { method: 'POST' });
    expect(noShowcase.status).toBe(429);
    const body = (await noShowcase.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'RATE_LIMITED',
      scope: 'daily',
      resetsAt: '2027-01-03T00:00:00.000Z',
    });
    expect(body).not.toHaveProperty('showcaseBatchId');
    // 20:30 to 00:00 UTC is 3 h 30 min.
    expect(noShowcase.headers.get('retry-after')).toBe(String(3.5 * 3600));

    await batchWith('sc', 'showcase');
    const withShowcase = await req('/v1/batches/sample', null, { method: 'POST' });
    expect(withShowcase.status).toBe(429);
    expect(await withShowcase.json()).toMatchObject({
      scope: 'daily',
      resetsAt: '2027-01-03T00:00:00.000Z',
      showcaseBatchId: 'sc',
    });
  });

  it('counts down: a minute before midnight it is 60 seconds, and never less than 1', async () => {
    await boot(CAP);
    await req('/v1/batches/sample', null, { method: 'POST' });
    vi.setSystemTime(Date.UTC(2027, 0, 2, 23, 59, 0));
    const res = await req('/v1/batches/sample', null, { method: 'POST' });
    expect(res.headers.get('retry-after')).toBe('60');
    vi.setSystemTime(Date.UTC(2027, 0, 2, 23, 59, 59, 999));
    expect(
      (await req('/v1/batches/sample', null, { method: 'POST' })).headers.get('retry-after'),
    ).toBe('1');
  });

  it('the internal cap says so too, with the same reset time', async () => {
    await boot(CAP);
    await req('/v1/batches/sample', CI, { method: 'POST' });
    const res = await req('/v1/batches/sample', CI, { method: 'POST' });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      scope: 'internal-daily',
      resetsAt: '2027-01-03T00:00:00.000Z',
    });
    expect(res.headers.get('retry-after')).toBe(String(3.5 * 3600));
  });
});
