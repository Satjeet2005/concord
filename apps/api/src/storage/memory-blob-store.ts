import { assertBlobSize, type BlobKind, type BlobStore } from './blob-store';

/** In-memory BlobStore for tests. The D1 implementation arrives with the schema in T-08. */
export class MemoryBlobStore implements BlobStore {
  private readonly rows = new Map<string, { kind: BlobKind; bytes: Uint8Array }>();

  get size(): number {
    return this.rows.size;
  }

  async put(key: string, bytes: Uint8Array, meta: { kind: BlobKind }): Promise<void> {
    assertBlobSize(bytes);
    this.rows.set(key, { kind: meta.kind, bytes: bytes.slice() });
  }

  async get(key: string): Promise<Uint8Array | null> {
    return this.rows.get(key)?.bytes.slice() ?? null;
  }

  async delete(key: string): Promise<void> {
    this.rows.delete(key);
  }
}
