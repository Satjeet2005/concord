import { type Chunk, type ChunkMeta, chunkMarkdown } from './chunk';
import type { Embedder, VectorFilter, VectorStore } from './types';

export const MIN_SCORE = 0.6;
export const TOP_K = 5;
export const MAX_RESULTS = 3;

export interface PolicyHit {
  clauseId: string;
  title: string;
  score: number;
  text: string;
  docType: ChunkMeta['docType'];
  vendorId?: string;
}

export interface RagDoc {
  docType: 'policy' | 'contract';
  vendorId?: string;
  markdown: string;
}

/** Chunks, embeds and stores documents. Chunk ids are deterministic, so re-running overwrites. */
export async function indexDocs(
  deps: { embedder: Embedder; store: VectorStore },
  docs: RagDoc[],
): Promise<{ chunks: number }> {
  const chunks: Chunk[] = docs.flatMap((d) =>
    chunkMarkdown(d.markdown, {
      docType: d.docType,
      ...(d.vendorId ? { vendorId: d.vendorId } : {}),
    }),
  );
  const vectors = await deps.embedder.embed(chunks.map((c) => c.meta.text));
  await deps.store.upsert(
    chunks.map((c, i) => ({ id: c.id, vector: vectors[i] ?? new Float32Array(), meta: c.meta })),
  );
  return { chunks: chunks.length };
}

/**
 * Embeds the query, asks the store for the 5 nearest chunks, and returns up to 3 that score at least
 * 0.6, best first. Several parts of one clause count once (the best part). Retrieval only supplies
 * citations; no rule waits on it.
 */
export async function searchPolicy(
  deps: { embedder: Embedder; store: VectorStore },
  query: string,
  filter: VectorFilter = {},
): Promise<PolicyHit[]> {
  const [vec] = await deps.embedder.embed([query]);
  if (!vec) return [];
  const hits = await deps.store.query(vec, { topK: TOP_K, filter });
  const seen = new Set<string>();
  const out: PolicyHit[] = [];
  for (const h of [...hits].sort((a, b) => b.score - a.score)) {
    if (h.score < MIN_SCORE) continue;
    const key = `${h.meta.vendorId ?? ''}:${h.meta.clauseId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      clauseId: h.meta.clauseId,
      title: h.meta.title,
      score: h.score,
      text: h.meta.text,
      docType: h.meta.docType,
      ...(h.meta.vendorId ? { vendorId: h.meta.vendorId } : {}),
    });
    if (out.length === MAX_RESULTS) break;
  }
  return out;
}
