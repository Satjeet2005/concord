# 0033: T-20 policy indexing and searchPolicy

Date: 2026-12-26

## Decisions
- Hand-written chunker (`apps/api/src/rag/chunk.ts`): one clause per chunk, 400 estimated tokens at 3 chars per token, over-budget clauses split by table-row group (header repeated) or by paragraph, chunk id `CT-3.2#1`; contract chunk ids are prefixed with the vendor id (`ven_X:CT-3.2#1`) so they do not collide across vendors. A test fails when any chunk, in the policy or any dev contract, is over budget.
- Interfaces `Embedder` and `VectorStore`; implementations `WorkersAiEmbedder` (bge-base-en-v1.5, 768 dims, cached in the D1 `embedding_cache` by text hash, bulk reads) and `VectorizeStore`. The cache stays in D1 (decision 0015), not KV as in 0003.
- `searchPolicy(query, { docType?, vendorId? })`: topK 5 with `returnMetadata: 'all'`, keep score at least 0.6, at most 3 results, several parts of one clause count once.
- `POST /v1/policy/reindex` (CI token, 202): the body carries the documents (`{ docs: [{ docType, vendorId?, markdown }] }`, at most 5 per request for the free-plan subrequest limit). The Worker does not bundle the corpus; `scripts/policy-rag.ts index` does the bulk load through wrangler remote bindings. This body shape refines the PRD row, which names no body.
- `remote: true` on the staging `ai` and `vectorize` bindings so `getPlatformProxy` reaches them; tests keep `remoteBindings: false`.
- Questions: 30 labelled (20 policy, 10 contract with a vendor filter) in `apps/api/test/fixtures/policy-questions.json`, written before the first run and not tuned afterwards.

## Result (staging index `concord-staging-policy`, 782 chunks from the policy and 40 dev contracts)
recall@3 = 0.967 (29/30). Gate 0.9 met. The one miss: "ordered in a smaller number than billed" returned AP-1.2, AP-5.2, AP-6.1 (all near 0.70) instead of AP-4.4. 30 query embeddings; indexing used 9 embedding calls.
