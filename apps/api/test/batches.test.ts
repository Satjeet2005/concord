import { type Batch, MAX_BLOB_BYTES, MAX_FILES_PER_BATCH } from '@concord/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { sha256HexBytes } from '../src/security';
import { D1BlobStore } from '../src/storage';
import { openDb } from './helpers/d1';
import { CI, type Fakes, fakePdf, makeEnv, TOKENS } from './helpers/env';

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
  for (const table of ['invoices', 'documents', 'batches', 'blobs']) {
    await t.d1.prepare(`DELETE FROM ${table}`).run();
  }
  f = await makeEnv(t.d1);
});

const call = (path: string, init: RequestInit = {}, token: string | null = TOKENS.clerk) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  return app.request(path, { ...init, headers }, f.env);
};
const createBatch = async (): Promise<string> => {
  const res = await call('/v1/batches', { method: 'POST' });
  expect(res.status).toBe(201);
  return ((await res.json()) as { batchId: string }).batchId;
};
const upload = (id: string, bytes: Uint8Array, headers: Record<string, string> = {}) =>
  call(`/v1/batches/${id}/files`, {
    method: 'PUT',
    body: bytes,
    headers: { 'content-type': 'application/pdf', 'x-filename': 'a.pdf', ...headers },
  });
const count = async (table: string): Promise<number> =>
  (await t.d1.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

describe('US-02: upload a batch of PDFs', () => {
  it('creates a batch, stores each file with a documents row, and moves to processing on start', async () => {
    const id = await createBatch();
    const a = fakePdf(2000, 1);
    const b = fakePdf(3000, 2);
    const ra = await upload(id, a, { 'x-filename': 'inv one.pdf' });
    const rb = await upload(id, b);
    expect(ra.status).toBe(201);
    const { docId, deduped } = (await ra.json()) as { docId: string; deduped: boolean };
    expect(deduped).toBe(false);
    expect(((await rb.json()) as { docId: string }).docId).not.toBe(docId);

    // The bytes are in blobs under pdf/{docId}, and the documents row points at them.
    expect(await new D1BlobStore(t.d1).get(`pdf/${docId}`)).toEqual(a);
    const doc = await t.d1
      .prepare('SELECT * FROM documents WHERE id = ?1')
      .bind(docId)
      .first<Record<string, unknown>>();
    expect(doc).toMatchObject({
      batch_id: id,
      filename: 'inv one.pdf',
      blob_key: `pdf/${docId}`,
      sha256: await sha256HexBytes(a),
    });

    const before = (await (await call(`/v1/batches/${id}`)).json()) as Batch;
    expect(before.status).toBe('created');
    expect(before.counts.documents).toBe(2);

    const start = await call(`/v1/batches/${id}/start`, { method: 'POST' });
    expect(start.status).toBe(202);
    expect(await start.json()).toEqual({ batchId: id, workflowId: id });
    expect(f.workflowsCreated).toEqual([{ id, params: { batchId: id, mode: 'full' } }]);

    const after = (await (await call(`/v1/batches/${id}`)).json()) as Batch;
    expect(after).toMatchObject({ status: 'processing', source: 'upload', workflowId: id });
    expect(after.counts.invoices.exception).toBe(0);
  });

  it('accepts exactly 1,900,000 bytes and rejects one more with PAYLOAD_TOO_LARGE naming both sizes', async () => {
    const id = await createBatch();
    const ok = await upload(id, fakePdf(MAX_BLOB_BYTES, 3));
    expect(ok.status).toBe(201);
    const { docId } = (await ok.json()) as { docId: string };
    const back = await new D1BlobStore(t.d1).get(`pdf/${docId}`);
    expect(back?.byteLength).toBe(MAX_BLOB_BYTES);

    const big = await upload(id, fakePdf(MAX_BLOB_BYTES + 1, 4));
    expect(big.status).toBe(413);
    expect(big.headers.get('content-type')).toContain('application/problem+json');
    const body = (await big.json()) as {
      code: string;
      detail: string;
      size: number;
      limit: number;
    };
    expect(body.code).toBe('PAYLOAD_TOO_LARGE');
    expect(body.detail).toContain('1,900,001');
    expect(body.detail).toContain('1,900,000');
    expect(await count('documents')).toBe(1);
  });

  it('stops reading a body with no Content-Length once it passes the limit', async () => {
    const id = await createBatch();
    let pulled = 0;
    const chunk = fakePdf(500_000);
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        pulled++;
        if (pulled > 100) return ctrl.close();
        ctrl.enqueue(chunk);
      },
    });
    const res = await call(`/v1/batches/${id}/files`, {
      method: 'PUT',
      body: stream,
      duplex: 'half',
      headers: { 'content-type': 'application/pdf' },
    } as RequestInit);
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(10); // 50 MB were on offer; we read about 2 MB
    expect(await count('blobs')).toBe(0);
  });

  it('refuses on the declared Content-Length without reading the body at all', async () => {
    const id = await createBatch();
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        pulled++;
        ctrl.enqueue(fakePdf(1000));
      },
    });
    const req = new Request(`http://x/v1/batches/${id}/files`, {
      method: 'PUT',
      body: stream,
      duplex: 'half',
      headers: {
        authorization: `Bearer ${TOKENS.clerk}`,
        'content-type': 'application/pdf',
        'content-length': String(MAX_BLOB_BYTES + 1),
      },
    } as RequestInit);
    const res = await app.fetch(req, f.env);
    expect(res.status).toBe(413);
    expect(((await res.json()) as { detail: string }).detail).toContain('1,900,001');
    expect(pulled).toBeLessThanOrEqual(1); // the runtime may prefetch one chunk; we never read it
  });

  it('rejects a file that is not a PDF or has the wrong content type', async () => {
    const id = await createBatch();
    const notPdf = await upload(id, new TextEncoder().encode('hello, not a pdf at all'));
    expect(notPdf.status).toBe(400);
    expect(((await notPdf.json()) as { code: string }).code).toBe('VALIDATION_FAILED');
    const png = await call(`/v1/batches/${id}/files`, {
      method: 'PUT',
      body: fakePdf(100),
      headers: { 'content-type': 'image/png' },
    });
    expect(png.status).toBe(400);
    const empty = await upload(id, new Uint8Array(0));
    expect(empty.status).toBe(400);
    expect(await count('documents')).toBe(0);
    expect(await count('blobs')).toBe(0);
  });

  it('skips a duplicate within a batch but not across batches', async () => {
    const id = await createBatch();
    const bytes = fakePdf(1500, 9);
    const first = (await (await upload(id, bytes)).json()) as { docId: string; deduped: boolean };
    const again = await upload(id, bytes, { 'x-filename': 'copy.pdf' });
    expect(again.status).toBe(201);
    expect(await again.json()).toEqual({ docId: first.docId, deduped: true });
    expect(await count('documents')).toBe(1);
    expect(await count('blobs')).toBe(1);

    const other = await createBatch();
    const second = (await (await upload(other, bytes)).json()) as {
      docId: string;
      deduped: boolean;
    };
    expect(second.deduped).toBe(false);
    expect(second.docId).not.toBe(first.docId);
    expect(await count('documents')).toBe(2);
  });

  it('holds at most 50 files per batch', async () => {
    const id = await createBatch();
    for (let i = 0; i < MAX_FILES_PER_BATCH; i++) {
      expect((await upload(id, fakePdf(200, i))).status).toBe(201);
    }
    const over = await upload(id, fakePdf(200, 999));
    expect(over.status).toBe(409);
    expect(((await over.json()) as { code: string }).code).toBe('INVALID_STATE');
    expect(await count('documents')).toBe(MAX_FILES_PER_BATCH);
    // A duplicate of an existing file is still answered, not refused.
    expect((await upload(id, fakePdf(200, 0))).status).toBe(201);
  });

  it('cleans the filename: no path, no control characters, a default when empty', async () => {
    const id = await createBatch();
    await upload(id, fakePdf(300, 1), { 'x-filename': '..\\..\\etc/passwd.pdf' });
    await upload(id, fakePdf(300, 2), { 'x-filename': '' });
    const names = (
      await t.d1
        .prepare('SELECT filename FROM documents ORDER BY filename')
        .all<{ filename: string }>()
    ).results.map((r) => r.filename);
    expect(names).toEqual(['passwd.pdf', 'upload.pdf']);
  });

  it('starting is idempotent, needs a file, and locks the batch against more uploads', async () => {
    const id = await createBatch();
    const empty = await call(`/v1/batches/${id}/start`, { method: 'POST' });
    expect(empty.status).toBe(409);
    await upload(id, fakePdf(400, 1));
    expect((await call(`/v1/batches/${id}/start`, { method: 'POST' })).status).toBe(202);
    const again = await call(`/v1/batches/${id}/start`, { method: 'POST' });
    expect(again.status).toBe(202);
    expect(f.workflowsCreated).toHaveLength(1);
    const late = await upload(id, fakePdf(400, 2));
    expect(late.status).toBe(409);
  });

  it('answers 404 for an unknown batch and 401 without a valid token on every route', async () => {
    expect((await upload('bat_NOPE', fakePdf(100))).status).toBe(404);
    expect((await call('/v1/batches/bat_NOPE')).status).toBe(404);
    expect((await call('/v1/batches/bat_NOPE/start', { method: 'POST' })).status).toBe(404);
    const id = await createBatch();
    for (const token of [null, 'wrong-token-of-sufficient-length']) {
      for (const [method, path] of [
        ['POST', '/v1/batches'],
        ['PUT', `/v1/batches/${id}/files`],
        ['POST', `/v1/batches/${id}/start`],
        ['GET', `/v1/batches/${id}`],
      ] as const) {
        const res = await call(path, { method }, token);
        expect(res.status, `${method} ${path}`).toBe(401);
        expect(((await res.json()) as { code: string }).code).toBe('UNAUTHORIZED');
      }
    }
  });

  it('rejects an over-long batch name', async () => {
    const res = await call('/v1/batches', {
      method: 'POST',
      body: JSON.stringify({ name: 'x'.repeat(121) }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(400);
  });
});

describe('US-01: load the sample batch with one call', () => {
  const load = (key: string, bytes: Uint8Array) =>
    app.request(
      '/v1/samples',
      {
        method: 'PUT',
        body: bytes,
        headers: { authorization: `Bearer ${CI}`, 'x-sample-key': key },
      },
      f.env,
    );

  it('returns a batchId, points documents at the pre-loaded rows without copying, and starts processing', async () => {
    expect((await load('c_0001/invoice_1.pdf', fakePdf(900, 1))).status).toBe(200);
    expect((await load('c_0001/po.pdf', fakePdf(800, 2))).status).toBe(200);
    expect(await count('blobs')).toBe(2);

    const res = await app.request('/v1/batches/sample', { method: 'POST' }, f.env); // no token
    expect(res.status).toBe(202);
    const { batchId } = (await res.json()) as { batchId: string };

    expect(await count('blobs')).toBe(2); // no copy
    const docs = (
      await t.d1
        .prepare('SELECT filename, blob_key FROM documents WHERE batch_id = ?1 ORDER BY blob_key')
        .bind(batchId)
        .all<{ filename: string; blob_key: string }>()
    ).results;
    expect(docs).toEqual([
      { filename: 'c_0001__invoice_1.pdf', blob_key: 'samples/c_0001/invoice_1.pdf' },
      { filename: 'c_0001__po.pdf', blob_key: 'samples/c_0001/po.pdf' },
    ]);
    expect(f.workflowsCreated).toEqual([{ id: batchId, params: { batchId, mode: 'full' } }]);

    const batch = (await (await call(`/v1/batches/${batchId}`)).json()) as Batch;
    expect(batch).toMatchObject({ source: 'sample', status: 'processing' });
    expect(batch.counts.documents).toBe(2);
  });

  it('collapses identical sample files and keeps each call as a new batch', async () => {
    await load('a/one.pdf', fakePdf(700, 5));
    await load('b/two.pdf', fakePdf(700, 5));
    const one = (await (
      await app.request('/v1/batches/sample', { method: 'POST' }, f.env)
    ).json()) as {
      batchId: string;
    };
    const two = (await (
      await app.request('/v1/batches/sample', { method: 'POST' }, f.env)
    ).json()) as {
      batchId: string;
    };
    expect(one.batchId).not.toBe(two.batchId);
    expect(await count('documents')).toBe(2); // one per batch, not two
  });

  it('says so when no samples are loaded', async () => {
    const res = await app.request('/v1/batches/sample', { method: 'POST' }, f.env);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('INVALID_STATE');
    expect(await count('batches')).toBe(0);
  });

  it('is limited per IP: the 11th call in a minute gets RATE_LIMITED', async () => {
    await load('a/one.pdf', fakePdf(300, 1));
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await app.request(
        '/v1/batches/sample',
        { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.7' } },
        f.env,
      );
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 202)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(f.limitCalls.every((k) => k === '203.0.113.7')).toBe(true);
  });

  it('loading samples needs the CI token and a PDF', async () => {
    const noToken = await app.request('/v1/samples', { method: 'PUT', body: fakePdf(100) }, f.env);
    expect(noToken.status).toBe(401);
    expect((await load('x/y.pdf', new TextEncoder().encode('nope, not pdf'))).status).toBe(400);
    expect((await load('../evil.pdf', fakePdf(100))).status).toBe(400);
    expect(await count('blobs')).toBe(0);
  });

  it('leaves the batch unstarted when the Workflow cannot be created, so a retry can start it', async () => {
    f = await makeEnv(t.d1, { workflowFails: 'workflow service down' });
    const id = await createBatch();
    await upload(id, fakePdf(300, 1));
    const res = await call(`/v1/batches/${id}/start`, { method: 'POST' });
    expect(res.status).toBe(500);
    const row = await t.d1
      .prepare('SELECT status FROM batches WHERE id = ?1')
      .bind(id)
      .first<{ status: string | null }>();
    expect(row?.status).toBeNull();
  });
});
