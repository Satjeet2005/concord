import { and, eq, inArray } from 'drizzle-orm';
import { type Db, inChunks } from '../db/client';
import { embeddingCache } from '../db/schema';
import { sha256Hex } from '../security';

/** Cache key for a piece of text: the same text always hashes the same. */
export const textHash = (text: string): Promise<string> => sha256Hex(text);

const toBytes = (v: Float32Array): Uint8Array =>
  new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));

const toVector = (b: ArrayBuffer | Uint8Array): Float32Array => {
  const bytes = b instanceof Uint8Array ? b : new Uint8Array(b);
  return new Float32Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
};

/** Embeddings cached in D1 by (text hash, model), so the same text is never embedded twice. */
export class EmbeddingCache {
  constructor(private readonly db: Db) {}

  async get(hash: string, model: string): Promise<Float32Array | null> {
    const row = await this.db
      .select()
      .from(embeddingCache)
      .where(and(eq(embeddingCache.textHash, hash), eq(embeddingCache.model, model)))
      .get();
    return row ? toVector(row.vector as unknown as ArrayBuffer) : null;
  }

  async put(hash: string, model: string, vector: Float32Array, now = Date.now()): Promise<void> {
    const bytes = toBytes(vector);
    await this.db
      .insert(embeddingCache)
      .values({
        textHash: hash,
        model,
        dims: vector.length,
        vector: bytes as never,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [embeddingCache.textHash, embeddingCache.model],
        set: { dims: vector.length, vector: bytes as never, createdAt: now },
      });
  }

  /** Many hashes in a few statements (D1 limits bound parameters and subrequests). */
  async getMany(hashes: string[], model: string): Promise<Map<string, Float32Array>> {
    const out = new Map<string, Float32Array>();
    const rows = await inChunks(hashes, (part) =>
      this.db
        .select()
        .from(embeddingCache)
        .where(and(inArray(embeddingCache.textHash, part), eq(embeddingCache.model, model))),
    );
    for (const r of rows) out.set(r.textHash, toVector(r.vector as unknown as ArrayBuffer));
    return out;
  }
}
