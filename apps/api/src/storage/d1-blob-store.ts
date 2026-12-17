import { assertBlobSize, type BlobKind, type BlobStore } from './blob-store';

const toHex = (buf: ArrayBuffer): string =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * BlobStore on the D1 `blobs` table (R2 needs a card; decision 0008). One row per blob, at most
 * 1,900,000 bytes. `put` is an upsert on the key. The size is checked in code first so the caller
 * gets a typed 413 error, and again by the table's CHECK constraint.
 */
export class D1BlobStore implements BlobStore {
  constructor(
    private readonly d1: D1Database,
    private readonly now: () => number = Date.now,
  ) {}

  async put(key: string, bytes: Uint8Array, meta: { kind: BlobKind }): Promise<void> {
    assertBlobSize(bytes);
    const sha = toHex(await crypto.subtle.digest('SHA-256', bytes));
    await this.d1
      .prepare(
        `INSERT INTO blobs (key, kind, size, sha256, data, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (key) DO UPDATE SET kind = excluded.kind, size = excluded.size,
           sha256 = excluded.sha256, data = excluded.data, created_at = excluded.created_at`,
      )
      .bind(key, meta.kind, bytes.byteLength, sha, bytes, this.now())
      .run();
  }

  async get(key: string): Promise<Uint8Array | null> {
    const row = await this.d1
      .prepare('SELECT data FROM blobs WHERE key = ?1')
      .bind(key)
      .first<{ data: ArrayBuffer | number[] }>();
    if (!row) return null;
    return row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data);
  }

  async delete(key: string): Promise<void> {
    await this.d1.prepare('DELETE FROM blobs WHERE key = ?1').bind(key).run();
  }
}
