import type { Db } from '../db/client';
import { EmbeddingCache, textHash } from '../embeddings/cache';
import type { Embedder } from './types';

export const EMBED_MODEL = '@cf/baai/bge-base-en-v1.5';
const BATCH = 100;

/** Workers AI embeddings, cached in D1 by text hash so the same text is never embedded twice. */
export class WorkersAiEmbedder implements Embedder {
  readonly model = EMBED_MODEL;
  constructor(
    private readonly ai: Ai,
    private readonly db: Db,
  ) {}

  async embed(texts: string[]): Promise<Float32Array[]> {
    const hashes = await Promise.all(texts.map(textHash));
    const cache = new EmbeddingCache(this.db);
    const found = await cache.getMany([...new Set(hashes)], this.model);
    const missing = [...new Set(hashes.filter((h) => !found.has(h)))];
    for (let i = 0; i < missing.length; i += BATCH) {
      const group = missing.slice(i, i + BATCH);
      const input = group.map((h) => texts[hashes.indexOf(h)] ?? '');
      const res = (await this.ai.run(EMBED_MODEL as never, { text: input } as never)) as {
        data?: number[][];
      };
      if (!res.data || res.data.length !== group.length) {
        throw new Error('Workers AI returned a wrong number of embeddings');
      }
      for (const [j, h] of group.entries()) {
        const vec = Float32Array.from(res.data[j] ?? []);
        found.set(h, vec);
        await cache.put(h, this.model, vec);
      }
    }
    return hashes.map((h) => found.get(h) ?? new Float32Array());
  }
}
