# 0015. T-08 D1 schema, migrations and masters import

Date: 2026-12-17 · Status: accepted

## Decision

- **21 tables.** The PRD's 19, plus `model_usage` and `embedding_cache`. The schema is Drizzle
  (`apps/api/src/db/schema.ts`); drizzle-kit generates the SQL into `apps/api/migrations/` and wrangler applies it
  (`wrangler d1 migrations apply DB --local`). Migrations are committed. They only ever add (the first one is
  `CREATE TABLE` and `CREATE INDEX`).
- **Usage counters and the embedding cache move from KV to D1** (supersedes the KV parts of 0003 and 0006; flag F3).
  KV allows 1,000 writes a day; D1 allows 100,000 row writes. `model_usage` is one row per model per Pacific date,
  updated by an atomic upsert, so concurrent calls never lose a count. `config:models` now says
  `usage: { store: "d1", table: "model_usage" }`. `pacificDate()` lives in `packages/core` (tested across both
  clock changes and the year boundary).
- **NOT NULL fixes** (so UNIQUE keys work, since SQLite treats NULLs as distinct): `field_extractions.line_no`
  `NOT NULL DEFAULT 0` (0 is a header field) and `exceptions.subject` `NOT NULL DEFAULT 'invoice'`.
- **`llm_calls` costs are micro-USD** (`cost_micro_usd`, `paid_equiv_micro_usd`), following 0011. You report cost in USD.
- **Deterministic ids** (`apps/api/src/db/ids.ts`): the same algorithm as Python's `det_id`, with four pinned shared
  vectors. One function per pipeline table (invoice, invoice line, field extraction, line match, exception, LLM call).
  Tests write each pipeline table twice and check for one row with the latest values.
- **`blobs`** table behind `BlobStore`: `D1BlobStore` passes the same contract tests as `MemoryBlobStore`
  (upsert, delete, exactly 1,900,000 bytes accepted, one byte more is a typed 413). The table also has a CHECK on size.
- **Masters import.** `POST /v1/masters/import` (body: any subset of `vendors`, `purchase_orders`, `grns` in the files
  the generator writes) and `GET /v1/masters/counts`, both behind the `CI_TOKEN` bearer token. One atomic batch of
  upserts, parents first. Bank accounts are hashed with `HASH_PEPPER` and the plain number is dropped. A request that
  needs more than 40 statements gets 413 `PAYLOAD_TOO_LARGE` (the free plan allows 50 queries per invocation), so
  `scripts/import-masters.ts` sends vendors 20 at a time and POs 10 at a time with their GRNs, then compares the
  counts with `manifest.json`. A GRN whose PO does not exist gets 409 and none of the request is written.
- **Error shape** for the whole API: `{ "error": { "code", "message" } }`.
- **Auth seeding.** `buildAuthSeed` makes a clerk, a manager and a CFO whose `approval_limit_paise` comes from
  `ap_policy.json` (NULL for the CFO), and `auth:token:{sha256}` KV entries holding `{ userId, role }`. Tokens must be
  at least 16 characters and distinct. `scripts/seed-auth.ts` reads `CONCORD_TOKEN_*` from the environment, passes
  none of them to wrangler, and prints only counts. I never open `.env`; you run the staging command.
- **Tests use a real local D1** through wrangler's `getPlatformProxy` (miniflare, in memory), applying the committed
  migration SQL. `@cloudflare/vitest-pool-workers` needs vitest 4 and this repo is on vitest 5. Each such test file
  takes a few seconds to start. T-15 revisits the Workers pool. The helper turns remote bindings off (`remoteBindings: false`), so tests never reach Cloudflare and need no login; CI has none.

## Staging

The initial migration and one import of the dev split go to `concord-staging-db` only (pre-approved by you, additive
only). The migration SQL and the results are in the T-08 report. Seeding staging auth needs your `.env`, so you run it.
