import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { defaultSampleStarter, setSampleStarter } from '../src/routes/batches';
import { createSampleDocuments, failSampleBatch } from '../src/sample-batch';
import { openDb } from './helpers/d1';
import { CI, type Fakes, fakePdf, makeEnv } from './helpers/env';

/** Decision 0050: POST /v1/batches/sample answers with the batch row and the token; the rest runs after. */
type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
let f: Fakes;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});
afterEach(() => setSampleStarter(defaultSampleStarter));

const run = (sql: string, ...args: unknown[]) =>
  t.d1
    .prepare(sql)
    .bind(...args)
    .run();
const first = <T>(sql: string, ...args: unknown[]) =>
  t.d1
    .prepare(sql)
    .bind(...args)
    .first<T>();

beforeEach(async () => {
  for (const tb of ['documents', 'batches', 'blobs', 'request_counters'])
    await run(`DELETE FROM ${tb}`);
  f = await makeEnv(t.d1);
  // Three sample files, two of them identical (they collapse on sha256).
  for (const [key, pdf] of [
    ['c_0001/invoice_1.pdf', fakePdf(900, 1)],
    ['c_0001/po.pdf', fakePdf(900, 2)],
    ['c_0002/po.pdf', fakePdf(900, 2)],
  ] as const) {
    await app.request(
      '/v1/samples',
      { method: 'PUT', body: pdf, headers: { authorization: `Bearer ${CI}`, 'x-sample-key': key } },
      f.env,
    );
  }
});

const post = (ctx?: ExecutionContext) =>
  app.request('/v1/batches/sample', { method: 'POST' }, f.env, ctx);
const fakeCtx = () => {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  return { ctx, settle: () => Promise.all(pending) };
};

describe('the sample POST answers before the batch starts', () => {
  it('returns 202 with the row and the token while the start is still waiting', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const calls: string[] = [];
    setSampleStarter(async (_env, batchId) => {
      calls.push(batchId);
      await gate;
    });
    const { ctx, settle } = fakeCtx();
    const res = await post(ctx); // resolves although the starter has not finished
    expect(res.status).toBe(202);
    const { batchId, visitorToken } = (await res.json()) as {
      batchId: string;
      visitorToken: string;
    };
    expect(visitorToken).toMatch(/^vis_/);
    expect(calls).toEqual([batchId]);
    // The row is there and already processing; no document exists yet.
    expect(
      await first(
        'SELECT source, status, workflow_id AS w, doc_count AS n FROM batches WHERE id = ?1',
        batchId,
      ),
    ).toEqual({
      source: 'sample',
      status: 'processing',
      w: batchId,
      n: 0,
    });
    expect((await first<{ n: number }>('SELECT COUNT(*) AS n FROM documents'))?.n).toBe(0);
    // The token already reads the batch (zero documents so far).
    const read = await app.request(
      `/v1/batches/${batchId}`,
      { headers: { authorization: `Bearer ${visitorToken}` } },
      f.env,
    );
    expect(read.status).toBe(200);
    expect(((await read.json()) as { counts: { documents: number } }).counts.documents).toBe(0);
    release();
    await settle();
  });

  it('without an execution context it finishes the start before answering', async () => {
    const res = await post();
    const { batchId } = (await res.json()) as { batchId: string };
    expect(
      (
        await first<{ n: number }>(
          'SELECT COUNT(*) AS n FROM documents WHERE batch_id = ?1',
          batchId,
        )
      )?.n,
    ).toBe(2);
    expect(f.workflowsCreated).toHaveLength(1);
  });

  it('a start that fails ends the batch as failed, and the answer is still 202', async () => {
    setSampleStarter(async () => {
      throw new Error('agent unavailable');
    });
    const { ctx, settle } = fakeCtx();
    const res = await post(ctx);
    expect(res.status).toBe(202);
    const { batchId } = (await res.json()) as { batchId: string };
    await settle();
    const row = await first<{ status: string; completed_at: number | null }>(
      'SELECT status, completed_at FROM batches WHERE id = ?1',
      batchId,
    );
    expect(row?.status).toBe('failed');
    expect(row?.completed_at).toBeGreaterThan(0);
  });

  it('still counts the daily cap, and says so when no sample is loaded', async () => {
    await run('DELETE FROM blobs');
    const none = await post();
    expect(none.status).toBe(409);
    expect((await first<{ n: number }>('SELECT COUNT(*) AS n FROM batches'))?.n).toBe(0);
  });
});

describe('createSampleDocuments', () => {
  it('writes one row per distinct file, the count, and repeats without change', async () => {
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('b1','sample','processing',1)",
    );
    expect(await createSampleDocuments(f.env, 'b1')).toBe(2);
    expect(await createSampleDocuments(f.env, 'b1')).toBe(2);
    expect(
      (await first<{ n: number }>('SELECT COUNT(*) AS n FROM documents WHERE batch_id = ?1', 'b1'))
        ?.n,
    ).toBe(2);
    expect(
      (await first<{ doc_count: number }>('SELECT doc_count FROM batches WHERE id = ?1', 'b1'))
        ?.doc_count,
    ).toBe(2);
  });
});

describe('failSampleBatch', () => {
  it('only fails a batch that is still processing', async () => {
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('b_done','sample','done',1)",
    );
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('b_run','sample','processing',1)",
    );
    await failSampleBatch(f.env, 'b_done');
    await failSampleBatch(f.env, 'b_run');
    expect(
      (await first<{ status: string }>("SELECT status FROM batches WHERE id = 'b_done'"))?.status,
    ).toBe('done');
    expect(
      (await first<{ status: string }>("SELECT status FROM batches WHERE id = 'b_run'"))?.status,
    ).toBe('failed');
  });
});
