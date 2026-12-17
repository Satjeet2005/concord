# 0003. Embeddings, chunking and vector store

Date: 2026-12-17 · Status: accepted

## Decision

- Embeddings: Workers AI `@cf/baai/bge-base-en-v1.5` (768 dimensions), inside the free 10,000 Neurons/day.
  Cost is 6,058 Neurons per million input tokens. Embeddings are cached in KV by text hash so the same text is never embedded twice.
- Chunking: a small hand-written splitter, one numbered clause per heading and at most about 400 tokens. No library.
- Vector store: Cloudflare Vectorize (free plan). 5 million stored dimensions is about 6,500 vectors at 768, enough for the policy and 40 contracts.
- All three sit behind `Embedder`, `Chunker` and `VectorStore` interfaces.

## Consequences

- KV allows only 1,000 writes/day on Free, so the embedding cache competes with other KV writes (flag F3).
- `s_desc` in line matching needs embeddings, but `packages/core` stays pure: it takes an injected similarity function.
