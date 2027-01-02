import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationStatements, openDb } from './helpers/d1';

/** 0009 rebuilds `batches` so its source check accepts 'showcase' (decision 0054). */
describe('migration 0009: batches accept the showcase source', () => {
  let t: Awaited<ReturnType<typeof openDb>>;
  beforeAll(async () => {
    t = await openDb({ migrations: (f) => f < '0009' });
  }, 60_000);
  afterAll(() => t.dispose());

  const one = async <T>(sql: string) => t.d1.prepare(sql).first<T>();

  it('refuses the showcase source before, keeps every row and reference after, then accepts it', async () => {
    const insert = (id: string, source: string) =>
      t.d1
        .prepare(
          "INSERT INTO batches (id, name, source, status, workflow_id, doc_count, created_at, completed_at) VALUES (?1, 'n', ?2, 'done', 'wf', 3, 1000, 2000)",
        )
        .bind(id, source)
        .run();
    await insert('b_up', 'upload');
    await insert('b_sm', 'sample');
    await t.d1
      .prepare(
        "INSERT INTO documents (id, batch_id, blob_key, created_at) VALUES ('d1', 'b_up', 'k', 1), ('d2', 'b_sm', 'k', 1)",
      )
      .run();
    await expect(insert('b_sh', 'showcase')).rejects.toThrow();

    await t.d1.batch(migrationStatements((f) => f.startsWith('0009')).map((s) => t.d1.prepare(s)));

    expect(await one<{ n: number }>('SELECT count(*) AS n FROM batches')).toEqual({ n: 2 });
    expect(await one<Record<string, unknown>>("SELECT * FROM batches WHERE id = 'b_sm'")).toEqual({
      id: 'b_sm',
      name: 'n',
      source: 'sample',
      status: 'done',
      workflow_id: 'wf',
      doc_count: 3,
      created_at: 1000,
      completed_at: 2000,
    });
    // The documents still point at their batches, and nothing dangles.
    expect(await one<{ n: number }>('SELECT count(*) AS n FROM documents')).toEqual({ n: 2 });
    expect((await t.d1.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    await expect(
      t.d1
        .prepare(
          "INSERT INTO documents (id, batch_id, blob_key, created_at) VALUES ('d3', 'nope', 'k', 1)",
        )
        .run(),
    ).rejects.toThrow();

    // The documents' own rules came across: one row per batch and hash, and a valid kind.
    const doc = (id: string, sha: string, kind: string) =>
      t.d1
        .prepare(
          "INSERT INTO documents (id, batch_id, sha256, kind, blob_key, created_at) VALUES (?1, 'b_up', ?2, ?3, 'k', 1)",
        )
        .bind(id, sha, kind)
        .run();
    await doc('d_a', 'aa', 'invoice');
    await expect(doc('d_b', 'aa', 'invoice')).rejects.toThrow();
    await expect(doc('d_c', 'bb', 'nonsense')).rejects.toThrow();

    await insert('b_sh', 'showcase');
    expect(await one<{ source: string }>("SELECT source FROM batches WHERE id = 'b_sh'")).toEqual({
      source: 'showcase',
    });
    await expect(insert('b_x', 'other')).rejects.toThrow();
  });
});
