# Cloudflare setup (staging, Workers Free plan)

Claude never runs these. You run them, then paste the ids back into `apps/api/wrangler.jsonc`
(every `REPLACE_WITH_*` value). Nothing here needs a paid plan or a card **unless a flag below says
otherwise**. If any command asks for a payment method, stop and tell me.

Run from the repo root. `W` is shorthand for the workspace's wrangler:

```bash
alias W='pnpm --filter @concord/api exec wrangler'
```

## 1. Log in

```bash
W login
W whoami          # confirm the account and that it shows the Free plan
```

## 2. Create the staging resources

Status 2026-12-17: D1, KV, Vectorize (with both metadata indexes), the AI Gateway and the four secrets are
done on the user's side. **R2 was skipped** because it requires a card; PDFs and span JSON live in D1 as BLOBs
(decision 0008), so there is no R2 command and no R2 binding.

```bash
# D1 (copy the printed database_id into d1_databases[0].database_id under env.staging)
W d1 create concord-staging-db

# KV (copy the printed id into kv_namespaces[0].id under env.staging)
W kv namespace create concord-staging-config

# Vectorize: 768 dimensions, cosine, bge-base-en-v1.5
W vectorize create concord-staging-policy --dimensions=768 --metric=cosine
# Metadata indexes MUST exist before any vector is inserted, or filters will not apply to them
W vectorize create-metadata-index concord-staging-policy --property-name=docType --type=string
W vectorize create-metadata-index concord-staging-policy --property-name=vendorId --type=string
```

The Workflow, the Durable Object class, and the Workers AI binding are created by
the deploy itself (T-27), not by a separate command. A staging `wrangler deploy --dry-run` (local, no
account calls) validates the config: it must print all seven bindings with no warning except the `cf` CLI notice.

Deployed 2026-12-17 (once, with the user's approval): `wrangler deploy --env staging` published
`concord-api-staging` at https://concord-api-staging.satjeet2005.workers.dev. `GET /v1/health` returns 200
`{"status":"ok"}`. Only that route exists. No remote D1 migrations have been run; T-08 will ask first.
Wrangler warned that `workers_dev` and Preview URLs are on by default because `wrangler.jsonc` does not set them.

## 3. AI Gateway (dashboard only, free plan)

1. Cloudflare dashboard, AI, AI Gateway, Create Gateway. Name it `concord-staging`; put that name in
   `vars.AI_GATEWAY_ID` under `env.staging`.
2. Turn **Caching** on (so eval reruns of unchanged prompts cost no Gemini quota). Leave the TTL at
   the default for now; we tune it in T-17.
3. Turn on **Authenticated Gateway** and create a gateway token (used as `AI_GATEWAY_TOKEN`).
4. The Gemini key is a Worker secret, not BYOK in the gateway (your choice, 2026-12-17).

Applied settings (2026-12-17): logging on (100k logs, delete oldest), caching on (default TTL), authenticated
gateway on. Rate limiting, spend limits and gateway retries are **off** because `llm/call.ts` owns throttling
and retries (decision 0006). Workers AI billing is set to Standard.

## 4. Secrets (staging)

Each command prompts for the value; nothing goes in a file or in chat.

| Secret | Why |
| --- | --- |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini free-tier key from Google AI Studio. Synthetic data only, ever (decision 0001). |
| `AI_GATEWAY_TOKEN` | Authenticates the Worker to your AI Gateway. |
| `HASH_PEPPER` | Pepper for the bank-account SHA-256 hash. Use a long random string. |
| `CI_TOKEN` | Lets CI `POST /v1/eval-runs`. Use a long random string. |

```bash
W secret put GOOGLE_GENERATIVE_AI_API_KEY --env staging
W secret put AI_GATEWAY_TOKEN --env staging
W secret put HASH_PEPPER --env staging
W secret put CI_TOKEN --env staging
```

If wrangler says the Worker does not exist yet and offers to create it, say yes: it is an empty
Worker and does not deploy our code.

## 5. Local development

```bash
cp apps/api/.dev.vars.example apps/api/.dev.vars    # then fill in your own values
cp .env.example .env                                  # used by scripts and the eval runner
pnpm --filter @concord/api dev                        # wrangler dev --local
```

Workers AI has no local emulation, and Vectorize has none in `--local`. Anything that needs them
(T-20 onward) uses `remote` bindings, which I will ask you about before running.

## 6. Free-plan limits we depend on

Read from the Cloudflare docs on 2026-12-17. "Not stated" means the page does not say; it is not a
confirmed absence. Daily limits reset at 00:00 UTC unless noted.

| Product | Free-plan limits that matter to us | Source |
| --- | --- | --- |
| Workers | 100,000 requests/day; **10 ms CPU per request**; 128 MB memory; **50 subrequests per request** (1,000 to Cloudflare services); 6 simultaneous outgoing connections | [limits](https://developers.cloudflare.com/workers/platform/limits/) |
| Workflows | **10 ms compute per step**; step duration unlimited; step result 1 MiB; **1,024 steps per Workflow**; 100,000 executions/day (shared with Workers requests); 100 concurrent instances; 100 MB state per instance; completed-instance retention 3 days; subrequests 50 per instance | [limits](https://developers.cloudflare.com/workflows/reference/limits/) |
| Durable Objects | **SQLite-backed only**; 100,000 requests/day; 13,000 GB-s/day; 5 million rows read/day; 100,000 rows written/day; 5 GB total | [limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| D1 | 10 databases; **500 MB per database** and 5 GB per account (tables and indexes both count); **2,000,000 bytes per string, BLOB or row**; 100 KB per SQL statement; 100 bound parameters per query; 100 columns per table; **5 million rows read/day**; **100,000 rows written/day** (a row counts once whatever its size; an index adds one more written row); **50 queries per Worker invocation**; 50 MB max query result; 7-day Time Travel | [limits](https://developers.cloudflare.com/d1/platform/limits/), [pricing](https://developers.cloudflare.com/d1/platform/pricing/) |
| KV | 100,000 reads/day; **1,000 writes/day**; 1,000 deletes/day; 1,000 lists/day; 1 write per second to the same key; 1 GB storage; 1,000 operations per invocation | [limits](https://developers.cloudflare.com/kv/platform/limits/), [pricing](https://developers.cloudflare.com/kv/platform/pricing/) |
| Vectorize | 100 indexes; **5 million stored vector dimensions** (about 6,500 vectors at 768); 30 million queried dimensions/month; max 1,536 dimensions per vector | [limits](https://developers.cloudflare.com/vectorize/platform/limits/), [pricing](https://developers.cloudflare.com/vectorize/platform/pricing/) |
| Workers AI | **10,000 Neurons/day**, then calls fail until reset; text generation 300 requests/minute for free-plan models; `bge-base-en-v1.5` costs 6,058 Neurons per million input tokens; ten large models need a paid billing method | [limits](https://developers.cloudflare.com/workers-ai/platform/limits/), [pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) |
| AI Gateway | 10 gateways per account; caching is free; 25 MB cacheable request size; 1-month max cache TTL; 100,000 stored logs per account (gateways created before 2026-09-24) | [limits](https://developers.cloudflare.com/ai-gateway/reference/limits/), [pricing](https://developers.cloudflare.com/ai-gateway/reference/pricing/) |
| Rate limiting binding | Config: limit and a period of 10 or 60 seconds, per location and approximate; needs Wrangler 4.36+ | [docs](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) |

## 7. Flags: things that may break the free plan

These are the places where the PRD's design meets a free-plan limit. None is confirmed to fail; each
needs a measurement or a check at the ticket named.

| # | Flag | Why it matters | When we find out |
| --- | --- | --- | --- |
| F1 | **10 ms CPU per request and per Workflow step.** | unpdf parsing, span merging, grounding, Hungarian matching and parsing large model JSON all burn CPU. My understanding (not confirmed in the pages above) is that time spent waiting on a model call or D1 does not count as CPU. | T-16 (parse) and T-19 (match): measure CPU per step on the largest layout. If a step needs more, it needs Workers Paid.  **Status (T-16, 2026-12-18), measured on staging with a temporary route (removed afterwards):** parsing one dev invoice per layout with unpdf and building spans, 25 cold calls (one per fresh deploy, 5 per layout) and 25 further calls, read from `wrangler tail`: **all 50 succeeded** (HTTP 200, outcome `ok`; no CPU-limit error) with **cpuTime 17 to 221 ms**, no call at or under 10 ms. Cold median about 90 ms (per layout 86 to 158); 10 calls reused an isolate and cost 17 to 44 ms. Node's `threadCpuUsage` gave about 140 ms cold, so it is a fair proxy. **The 10 ms limit is documented but was not enforced on this account today, and nothing promises it stays that way.** T-16 ships on unpdf behind a `PdfTextExtractor` interface; T-16b adds a custom extractor that must reach a cold median of 10 ms or less (decision 0024). The Hungarian matching and model-JSON parsing (T-19, T-17) still need their own measurement. |
| F2 | **50 subrequests per request or Workflow instance; 50 D1 queries per invocation.** | One invoice makes an extract call, maybe a repair call, up to 6 agent steps plus tool calls, plus D1 and KV operations. The match step writes many rows. The pages do not say whether each Workflow step gets its own budget. | T-18. Mitigation: batch D1 writes, keep steps small. If budgets are per instance, a 50-invoice batch cannot fit, and we need Workers Paid or smaller batches. |
| F3 | **KV: 1,000 writes/day.** | Resolved in T-08 (decision 0015): the per-model daily usage counters (`model_usage`) and the embedding cache (`embedding_cache`) moved to D1, which allows 100,000 row writes a day. KV keeps only config, prompts and auth tokens, which are written rarely. | Done. |
| F4 | **Workflows: 1,024 steps per Workflow on Free.** | The PRD estimates about 350 steps for 50 invoices, but retries and per-PO steps add to it. | T-18. Batches of about 50 should fit. |
| F5 | ~~R2: payment method~~ **Resolved.** R2 required a card, so it is not used. | Files now live in D1 as BLOBs behind a `BlobStore` interface (decision 0008). | Done. Changing back to R2 later is a config change behind the interface. |
| F6 | **Rate-limit binding on Free: not stated.** | Used on `/v1/batches/sample` and `/v1/ask`. | T-15. Fallback is a counter in a Durable Object. **Status (T-15, 2026-12-18): not enforced on staging, so replaced by D1 counters (decision 0023).** The limiter ran first in the chain (the 409 came from the handler after it). `POST /v1/batches/sample` returned 409 (no samples loaded) for 12 sequential and 40 parallel calls with no 429, against a limit of 10 per 60 s. The middleware is covered by tests with a fake binding, so either the binding does not count on this plan or its counts are too loose to rely on. Decision pending before any sample is loaded. |
| F7 | **Workers AI: 10,000 Neurons/day is shared.** | Embeddings and the gpt-oss-20b fallback draw from the same pool. A failed call after the limit is an error, not a slowdown. | T-17 and T-20. Embeddings are cached in KV by text hash so we never embed the same text twice. |
| F8 | **D1: 5 million rows read/day, 500 MB per database.** | Metrics queries that scan tables, and running totals computed by summing earlier invoices, read many rows. | T-19 and T-23. Keep the indexes in the PRD. |
| F9 | **Workers CPU limit on Durable Objects is unclear.** | The Durable Objects page says 30 seconds by default and defers to the Workers page, which says 10 ms on Free. | T-18. |
| F10 | **Workers Logs and Logpush limits on Free: not checked.** | `observability` is enabled in `wrangler.jsonc`. | T-02. |
| F11 | **AI Gateway logs for gateways created after 2026-09-24** use Workers Logs limits, which I did not read. | Your new gateway falls in this group. | T-02. |
| F12 | **D1 row limit: 2,000,000 bytes per BLOB or row.** | A PDF or span JSON over this cannot be stored. We cap blobs at 1,900,000 bytes and reject a bigger upload with 413 `PAYLOAD_TOO_LARGE` naming both sizes. The PRD's 10 MB upload limit is now 1.9 MB. Hashing and copying a 1.9 MB file also spends CPU (F1). | T-05 (largest rendered invoice must fit), T-15. |
| F13 | **D1 storage: 500 MB per database.** | Tables and indexes both count. Each eval run uploads its documents again (deduplication is per batch), so repeated runs fill the database. | Measured in T-05: all 694 PDFs of both splits total 9.6 MB (largest 19 KB), so one full upload is about 10 MB and a 500 MB database holds roughly 50 full runs. Proposal, not yet built: delete the blobs of finished eval batches. |
| F14 | **Binding a BLOB to a query.** | The pages do not say whether a bound BLOB counts toward the 100 KB statement limit (they cap bound parameters at 100), or what the largest value a Worker can read back is. | T-08: write and read a 1.9 MB blob locally, then once on staging. If it fails, the cap drops or blobs are split into chunk rows. **Status (T-08):** a 1,900,000-byte blob writes and reads back correctly on local D1 (tests run it for both stores). The staging check waits for T-15's upload route, which is the first deployed code path that writes a blob. **Status: verified on staging (2026-12-18).** A 1,900,000-byte upload returned 201 and a 1,900,001-byte upload returned 413. A read-only query on `concord-staging-db` then showed `size` 1,900,000, `length(data)` 1,900,000 and a `sha256` equal to the uploaded file's, so a full-size blob writes and reads back through D1 from a deployed Worker. |
| F2a | **Result (staging, 2026-12-17):** a masters import of the dev split (40 vendors, 120 POs, 544 PO lines, 152 GRNs) in requests of at most 40 statements each returned no 413 and no CPU error. So a `db.batch()` of up to 40 statements fits the free plan; whether `batch()` counts each statement toward the 50-query limit is still not shown, since no request went past 40. | Done for T-08. F1 and F2 stay open for T-16/T-18. **Re-import (2026-12-17):** after generator 0.3.2 the staging masters were cleared (approved `DELETE` batch on the five master tables) and re-imported: 40 vendors, 120 POs, 544 PO lines, 152 GRNs, 687 GRN lines, matching the manifest. Staging is in sync with generator 0.3.2. |
| F15 | **D1 rows written: 100,000/day.** | A blob insert is one row plus one per index. Batch inserts with `db.batch()` (F2). | T-15, T-18. |

## 8. Gemini free tier (outside Cloudflare)

Limits from your AI Studio project (per project, RPD resets at midnight Pacific): `gemini-3.5-flash-lite`
15 RPM, 250K TPM, 500 RPD; `gemini-3.8-flash` 5 RPM, 250K TPM, 20 RPD. They live in
`apps/api/config/models.default.json`, not in code. Free-tier content may be used by Google, so only
synthetic data ever goes through it.

## Node scripts on a slow IPv4-only network

Scripts in `scripts/` import `./net-setup` first. It calls `net.setDefaultAutoSelectFamilyAttemptTimeout(2000)`, because Node's default of about 250 ms per address attempt fails with `ETIMEDOUT` or `ENETUNREACH` on a slow IPv4 path with no IPv6, even when `curl` to the same URL works. Any new script that makes network calls must import it before anything else.
