# 0008. Store PDFs and span JSON in D1, not R2

Date: 2026-12-17 · Status: accepted · Supersedes the R2 parts of the PRD

## Context

The project must run with no card on file. R2 asked for a card when the user tried to enable it, so it is not
available. The PRD stored raw PDFs and parsed span JSON in R2 (`pdf/{docId}.pdf`, `spans/{docId}.json`).

D1 limits (Workers Free, from the Cloudflare docs read on 2026-12-17):

| Limit | Value |
| --- | --- |
| Max string, BLOB or row size | 2,000,000 bytes |
| Max database size / account storage | 500 MB / 5 GB, tables and indexes both count |
| Rows written per day | 100,000 (a row counts once whatever its size; an index adds a written row) |
| Rows read per day | 5 million |
| SQL statement length / bound parameters | 100 KB / 100 |
| Max query result size | 50 MB |

The pages do not say whether a bound BLOB counts toward the 100 KB statement limit, or what the largest value
a Worker can read back is. That is flag F14 and is tested in T-08.

## Options

1. **BLOBs in D1 behind a `BlobStore` interface.** No new service. Hard cap of one row per file. **Chosen.**
2. Chunk large files across several rows: lifts the cap, adds code and more rows written. Not needed while synthetic invoices are small.
3. Keep the PDFs only in the client and send text: loses the PDF viewer and re-parsing. Rejected.

## Decision

- New table `blobs (key, kind, size, sha256, data, created_at)`, with `size <= 1,900,000`. Keys: `pdf/{docId}`, `spans/{docId}`, and `samples/...` for the sample batch.
- `documents.r2_key` becomes `documents.blob_key`. The `FILES` binding and every `r2_buckets` entry are removed.
- Max blob and max upload: **1,900,000 bytes** (the 2,000,000-byte row limit minus 100,000 for the key, metadata and encoding). It lives in `packages/contracts` (`MAX_BLOB_BYTES`) so the UI can check too.
- An upload over the limit is rejected with HTTP 413, problem code `PAYLOAD_TOO_LARGE`, and a message that names the file size and the limit. `BlobTooLargeError` in `apps/api/src/storage/` carries it.
- The PRD upload limit changes from 10 MB to 1.9 MB. The page limit (10 pages) is unchanged.
- `BlobStore` (`put` upsert, `get`, `delete`) is the only way code touches files. An in-memory implementation exists now; the D1 one arrives with the schema in T-08.
- The PRD table count goes from eighteen to nineteen.

## Consequences

- 500 MB per database and repeated eval runs: each run re-uploads its documents. A retention rule for finished eval batches is proposed (flag F13), not built.
- `/v1/health` checks D1, KV and Vectorize (no R2).
- If a card is ever acceptable, R2 comes back behind the same interface.
- CLAUDE.md's Approved stack still lists R2; it is simply unused.
