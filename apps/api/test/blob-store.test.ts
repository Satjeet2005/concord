import { MAX_BLOB_BYTES } from '@concord/contracts';
import { describe, expect, it } from 'vitest';
import { BlobTooLargeError, MemoryBlobStore } from '../src/storage';

const bytes = (n: number): Uint8Array => new Uint8Array(n).fill(7);

describe('BlobStore (in-memory implementation)', () => {
  it('stores and returns bytes by key', async () => {
    const store = new MemoryBlobStore();
    await store.put('pdf/doc_1', bytes(10), { kind: 'pdf' });
    expect(await store.get('pdf/doc_1')).toEqual(bytes(10));
    expect(await store.get('pdf/missing')).toBeNull();
  });

  it('put is an upsert: writing the same key twice keeps one row', async () => {
    const store = new MemoryBlobStore();
    await store.put('spans/doc_1', bytes(5), { kind: 'spans' });
    await store.put('spans/doc_1', bytes(6), { kind: 'spans' });
    expect(store.size).toBe(1);
    expect((await store.get('spans/doc_1'))?.length).toBe(6);
  });

  it('accepts a blob exactly at the limit', async () => {
    const store = new MemoryBlobStore();
    await store.put('pdf/doc_max', bytes(MAX_BLOB_BYTES), { kind: 'pdf' });
    expect(store.size).toBe(1);
  });

  it('rejects a blob one byte over the limit with a clear, typed error', async () => {
    const store = new MemoryBlobStore();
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
    expect(store.size).toBe(0);
  });

  it('deletes a key and ignores a missing one', async () => {
    const store = new MemoryBlobStore();
    await store.put('pdf/doc_1', bytes(1), { kind: 'pdf' });
    await store.delete('pdf/doc_1');
    await store.delete('pdf/doc_1');
    expect(await store.get('pdf/doc_1')).toBeNull();
  });
});
