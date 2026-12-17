import { MAX_BLOB_BYTES } from '@concord/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type BlobStore, BlobTooLargeError, D1BlobStore, MemoryBlobStore } from '../src/storage';
import { openDb } from './helpers/d1';

const bytes = (n: number): Uint8Array => new Uint8Array(n).fill(7);

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

/** The same contract runs against both implementations: they must be interchangeable. */
const implementations: Array<{
  name: string;
  make: () => Promise<{ store: BlobStore; rows: () => Promise<number> }>;
}> = [
  {
    name: 'MemoryBlobStore',
    make: async () => {
      const store = new MemoryBlobStore();
      return { store, rows: async () => store.size };
    },
  },
  {
    name: 'D1BlobStore',
    make: async () => {
      await t.d1.prepare('DELETE FROM blobs').run();
      return {
        store: new D1BlobStore(t.d1),
        rows: async () =>
          (await t.d1.prepare('SELECT COUNT(*) AS n FROM blobs').first<{ n: number }>())?.n ?? -1,
      };
    },
  },
];

describe.each(implementations)('BlobStore contract: $name', ({ make }) => {
  let store: BlobStore;
  let rows: () => Promise<number>;
  beforeEach(async () => {
    ({ store, rows } = await make());
  });

  it('stores and returns bytes by key', async () => {
    await store.put('pdf/doc_1', bytes(10), { kind: 'pdf' });
    expect(await store.get('pdf/doc_1')).toEqual(bytes(10));
    expect(await store.get('pdf/missing')).toBeNull();
  });

  it('returns every byte value unchanged', async () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    await store.put('spans/all', all, { kind: 'spans' });
    expect(await store.get('spans/all')).toEqual(all);
  });

  it('put is an upsert: writing the same key twice keeps one row with the latest bytes', async () => {
    await store.put('spans/doc_1', bytes(5), { kind: 'spans' });
    await store.put('spans/doc_1', bytes(6), { kind: 'spans' });
    expect(await rows()).toBe(1);
    expect((await store.get('spans/doc_1'))?.length).toBe(6);
  });

  it('accepts a blob exactly at the limit', async () => {
    await store.put('pdf/doc_max', bytes(MAX_BLOB_BYTES), { kind: 'pdf' });
    expect(await rows()).toBe(1);
    expect((await store.get('pdf/doc_max'))?.byteLength).toBe(MAX_BLOB_BYTES);
  });

  it('rejects a blob one byte over the limit with a clear, typed error and writes nothing', async () => {
    const err = await store
      .put('pdf/doc_big', bytes(MAX_BLOB_BYTES + 1), { kind: 'pdf' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BlobTooLargeError);
    const e = err as BlobTooLargeError;
    expect(e.code).toBe('PAYLOAD_TOO_LARGE');
    expect(e.size).toBe(MAX_BLOB_BYTES + 1);
    expect(e.max).toBe(MAX_BLOB_BYTES);
    expect(e.message).toContain('1,900,001 bytes');
    expect(e.message).toContain('1,900,000');
    expect(await rows()).toBe(0);
  });

  it('deletes a key and ignores a missing one', async () => {
    await store.put('pdf/doc_1', bytes(1), { kind: 'pdf' });
    await store.delete('pdf/doc_1');
    await store.delete('pdf/doc_1');
    expect(await store.get('pdf/doc_1')).toBeNull();
  });
});

describe('D1BlobStore specifics', () => {
  it('records size, kind and the SHA-256 of the bytes', async () => {
    await t.d1.prepare('DELETE FROM blobs').run();
    const store = new D1BlobStore(t.d1, () => 1234);
    await store.put('pdf/doc_s', new TextEncoder().encode('abc'), { kind: 'pdf' });
    const row = await t.d1
      .prepare('SELECT kind, size, sha256, created_at FROM blobs WHERE key = ?1')
      .bind('pdf/doc_s')
      .first<{ kind: string; size: number; sha256: string; created_at: number }>();
    expect(row).toEqual({
      kind: 'pdf',
      size: 3,
      // sha256("abc")
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      created_at: 1234,
    });
  });

  it('the table itself refuses an oversized row even if the code check were skipped', async () => {
    await expect(
      t.d1
        .prepare(
          `INSERT INTO blobs (key, kind, size, data, created_at) VALUES ('raw_big', 'pdf', ?1, x'00', 1)`,
        )
        .bind(MAX_BLOB_BYTES + 1)
        .run(),
    ).rejects.toThrow();
  });
});
