import type { ChunkMeta } from './chunk';

/** Turns texts into vectors. Production: Workers AI bge-base-en-v1.5 behind a D1 cache. */
export interface Embedder {
  readonly model: string;
  embed(texts: string[]): Promise<Float32Array[]>;
}

export interface VectorItem {
  id: string;
  vector: Float32Array;
  meta: ChunkMeta;
}

export interface VectorHit {
  id: string;
  score: number;
  meta: ChunkMeta;
}

export interface VectorFilter {
  docType?: 'policy' | 'contract';
  vendorId?: string;
}

export interface VectorStore {
  upsert(items: VectorItem[]): Promise<void>;
  query(vector: Float32Array, opts: { topK: number; filter?: VectorFilter }): Promise<VectorHit[]>;
}
