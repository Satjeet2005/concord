import type { ChunkMeta } from './chunk';
import type { VectorFilter, VectorHit, VectorItem, VectorStore } from './types';

const BATCH = 500;

/** Vectorize behind `VectorStore`. Metadata indexes on docType and vendorId must exist first. */
export class VectorizeStore implements VectorStore {
  constructor(private readonly index: VectorizeIndex) {}

  async upsert(items: VectorItem[]): Promise<void> {
    for (let i = 0; i < items.length; i += BATCH) {
      await this.index.upsert(
        items.slice(i, i + BATCH).map((it) => ({
          id: it.id,
          values: Array.from(it.vector),
          metadata: it.meta as unknown as Record<string, VectorizeVectorMetadata>,
        })),
      );
    }
  }

  async getByIds(ids: string[]): Promise<Array<{ id: string; meta: ChunkMeta }>> {
    if (ids.length === 0) return [];
    const rows = await this.index.getByIds(ids);
    return rows.map((r) => ({ id: r.id, meta: r.metadata as unknown as ChunkMeta }));
  }

  async query(
    vector: Float32Array,
    opts: { topK: number; filter?: VectorFilter },
  ): Promise<VectorHit[]> {
    const filter: Record<string, string> = {};
    if (opts.filter?.docType) filter.docType = opts.filter.docType;
    if (opts.filter?.vendorId) filter.vendorId = opts.filter.vendorId;
    const res = await this.index.query(Array.from(vector), {
      topK: opts.topK,
      returnMetadata: 'all',
      ...(Object.keys(filter).length > 0 ? { filter } : {}),
    });
    return res.matches.map((m) => ({
      id: m.id,
      score: m.score,
      meta: m.metadata as unknown as ChunkMeta,
    }));
  }
}
