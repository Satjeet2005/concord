import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanupSamples, SAMPLE_TTL_MS } from '../src/cleanup';
import { openDb } from './helpers/d1';

describe('cleanupSamples (the daily cron, decision 0043)', () => {
  let t: Awaited<ReturnType<typeof openDb>>;
  beforeAll(async () => {
    t = await openDb();
  }, 60_000);
  afterAll(() => t.dispose());

  const NOW = Date.UTC(2026, 11, 28, 21, 0, 0);
  const n = async (sql: string) => (await t.d1.prepare(sql).first<{ n: number }>())?.n ?? -1;

  async function seed(
    batch: string,
    source: 'sample' | 'upload',
    createdAt: number,
    status: 'done' | 'processing' | 'failed' = 'done',
  ) {
    const q = (sql: string, ...v: unknown[]) =>
      t.d1
        .prepare(sql)
        .bind(...v)
        .run();
    await q(
      'INSERT INTO batches (id, source, status, created_at) VALUES (?1,?2,?3,?4)',
      batch,
      source,
      status,
      createdAt,
    );
    await q(
      'INSERT INTO documents (id, batch_id, blob_key, created_at) VALUES (?1,?2,?3,?4)',
      `doc_${batch}`,
      batch,
      'samples/a.pdf',
      createdAt,
    );
    await q(
      "INSERT INTO invoices (id, batch_id, doc_id, status, created_at, updated_at) VALUES (?1,?2,?3,'ready',?4,?4)",
      `inv_${batch}`,
      batch,
      `doc_${batch}`,
      createdAt,
    );
    await q(
      'INSERT INTO invoice_lines (id, invoice_id, line_no) VALUES (?1,?2,1)',
      `il_${batch}`,
      `inv_${batch}`,
    );
    await q(
      "INSERT INTO line_matches (id, invoice_line_id, status) VALUES (?1,?2,'matched')",
      `lm_${batch}`,
      `il_${batch}`,
    );
    await q(
      "INSERT INTO exceptions (id, invoice_id, code, severity, status, created_at) VALUES (?1,?2,'NO_PO','block','open',?3)",
      `exc_${batch}`,
      `inv_${batch}`,
      createdAt,
    );
    await q(
      "INSERT INTO field_extractions (id, invoice_id, field, line_no, prompt_version) VALUES (?1,?2,'invoiceNumber',0,'extract.invoice@v4')",
      `fe_${batch}`,
      `inv_${batch}`,
    );
    await q(
      "INSERT INTO invoice_failures (invoice_id, reason, created_at) VALUES (?1,'X',?2)",
      `inv_${batch}`,
      createdAt,
    );
    await q(
      "INSERT INTO llm_calls (id, batch_id, invoice_id, purpose, created_at) VALUES (?1,?2,?3,'extract',?4)",
      `llm_${batch}`,
      batch,
      `inv_${batch}`,
      createdAt,
    );
    await q(
      "INSERT INTO request_counters (scope, bucket, count, updated_at) VALUES ('batch:gemini',?1,3,?2)",
      batch,
      createdAt,
    );
  }

  it('removes a sample batch stuck in processing (or failed) once it is older than 24 h, and keeps a young one', async () => {
    await seed('stuck_old', 'sample', NOW - SAMPLE_TTL_MS - 1000, 'processing');
    await seed('failed_old', 'sample', NOW - SAMPLE_TTL_MS - 1000, 'failed');
    await seed('stuck_young', 'sample', NOW - 60_000, 'processing');
    expect((await cleanupSamples({ DB: t.d1 }, NOW)).batches).toBe(2);
    expect(await n("SELECT COUNT(*) AS n FROM batches WHERE id = 'stuck_young'")).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM batches WHERE id LIKE '%_old'")).toBe(0);
  });

  it('deletes sample batches older than 24 h with their rows, and nothing else', async () => {
    await t.d1
      .prepare(
        "INSERT INTO blobs (key, kind, size, sha256, data, created_at) VALUES ('samples/a.pdf','pdf',3,'abc',x'010203',?1)",
      )
      .bind(NOW)
      .run();
    await seed('old_sample', 'sample', NOW - SAMPLE_TTL_MS - 1000);
    await seed('new_sample', 'sample', NOW - SAMPLE_TTL_MS + 60_000);
    await seed('old_real', 'upload', NOW - 10 * SAMPLE_TTL_MS);
    await t.d1
      .prepare(
        "INSERT INTO request_counters (scope, bucket, count, updated_at) VALUES ('rpm:m','1',2,?1),('rpm:m','2',2,?2)",
      )
      .bind(NOW - 2 * SAMPLE_TTL_MS, NOW - 1000)
      .run();

    const r = await cleanupSamples({ DB: t.d1 }, NOW);
    expect(r).toEqual({ batches: 1, invoices: 1 });
    expect(await n("SELECT COUNT(*) AS n FROM batches WHERE id = 'old_sample'")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM invoices WHERE id = 'inv_old_sample'")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM line_matches WHERE id = 'lm_old_sample'")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM exceptions WHERE id = 'exc_old_sample'")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM llm_calls WHERE id = 'llm_old_sample'")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM request_counters WHERE bucket = 'old_sample'")).toBe(
      0,
    );
    // A recent sample, a real batch (however old) and the pre-loaded sample PDF stay.
    for (const b of ['new_sample', 'old_real']) {
      expect(await n(`SELECT COUNT(*) AS n FROM batches WHERE id = '${b}'`)).toBe(1);
      expect(await n(`SELECT COUNT(*) AS n FROM invoices WHERE id = 'inv_${b}'`)).toBe(1);
      expect(await n(`SELECT COUNT(*) AS n FROM line_matches WHERE id = 'lm_${b}'`)).toBe(1);
    }
    expect(await n("SELECT COUNT(*) AS n FROM blobs WHERE key = 'samples/a.pdf'")).toBe(1);
    // The old per-minute budget row goes, the fresh one stays.
    expect(await n("SELECT COUNT(*) AS n FROM request_counters WHERE scope = 'rpm:m'")).toBe(1);
  });

  it('keeps the shared extraction rows of a document when the batches that used it go (decision 0053)', async () => {
    await seed('shared_old', 'sample', NOW - SAMPLE_TTL_MS - 1000);
    await t.d1
      .prepare(
        "INSERT INTO field_extractions (id, invoice_id, field, line_no, prompt_version) VALUES ('fe_shared', '@doc:abc123', 'invoiceNumber', 0, 'extract.invoice@v4')",
      )
      .run();
    expect(await cleanupSamples({ DB: t.d1 }, NOW)).toEqual({ batches: 1, invoices: 1 });
    // The batch's own rows went; the document's shared row is still there for the next batch.
    expect(await n("SELECT COUNT(*) AS n FROM field_extractions WHERE id = 'fe_shared_old'")).toBe(
      0,
    );
    expect(await n("SELECT COUNT(*) AS n FROM field_extractions WHERE id = 'fe_shared'")).toBe(1);
  });

  it('a second run finds nothing', async () => {
    expect(await cleanupSamples({ DB: t.d1 }, NOW)).toEqual({ batches: 0, invoices: 0 });
  });
});
