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

```bash
# D1 (copy the printed database_id into d1_databases[0].database_id under env.staging)
W d1 create concord-staging-db

# R2 (see flag F5 first: confirm R2 does not ask for a card)
W r2 bucket create concord-staging-files

# KV (copy the printed id into kv_namespaces[0].id under env.staging)
W kv namespace create concord-staging-config

# Vectorize: 768 dimensions, cosine, bge-base-en-v1.5
W vectorize create concord-staging-policy --dimensions=768 --metric=cosine
# Metadata indexes MUST exist before any vector is inserted, or filters will not apply to them
W vectorize create-metadata-index concord-staging-policy --property-name=docType --type=string
W vectorize create-metadata-index concord-staging-policy --property-name=vendorId --type=string
```

The Workflow, the Durable Object class, the Workers AI binding and the rate limiter are created by
the deploy itself (T-02/T-27), not by a separate command.

## 3. AI Gateway (dashboard only, free plan)

1. Cloudflare dashboard, AI, AI Gateway, Create Gateway. Name it `concord-staging`; put that name in
   `vars.AI_GATEWAY_ID` under `env.staging`.
2. Turn **Caching** on (so eval reruns of unchanged prompts cost no Gemini quota). Leave the TTL at
   the default for now; we tune it in T-17.
3. Turn on **Authenticated Gateway** and create a gateway token (used as `AI_GATEWAY_TOKEN`).
4. Add your Google AI Studio key as a provider key for Google AI Studio (BYOK), or keep it as a
   Worker secret below. Tell me which you chose so I record it.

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
| D1 | 10 databases; **500 MB per database**; 5 GB per account; **5 million rows read/day**; **100,000 rows written/day**; **50 queries per Worker invocation**; 7-day Time Travel | [limits](https://developers.cloudflare.com/d1/platform/limits/), [pricing](https://developers.cloudflare.com/d1/platform/pricing/) |
| R2 | 10 GB-month storage; 1 million Class A and 10 million Class B requests/month; free egress; Standard storage only | [pricing](https://developers.cloudflare.com/r2/pricing/) |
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
| F1 | **10 ms CPU per request and per Workflow step.** | unpdf parsing, span merging, grounding, Hungarian matching and parsing large model JSON all burn CPU. My understanding (not confirmed in the pages above) is that time spent waiting on a model call or D1 does not count as CPU. | T-16 (parse) and T-19 (match): measure CPU per step on the largest layout. If a step needs more, it needs Workers Paid. |
| F2 | **50 subrequests per request or Workflow instance; 50 D1 queries per invocation.** | One invoice makes an extract call, maybe a repair call, up to 6 agent steps plus tool calls, plus D1, KV and R2 operations. The match step writes many rows. The pages do not say whether each Workflow step gets its own budget. | T-18. Mitigation: batch D1 writes, keep steps small. If budgets are per instance, a 50-invoice batch cannot fit, and we need Workers Paid or smaller batches. |
| F3 | **KV: 1,000 writes/day.** | The per-model daily usage counters, embedding cache entries and config writes all write to KV. About 170 model calls per test run plus first-time embeddings fits, but a heavy day will not. | T-17. Fallback: keep usage counters in D1 (100,000 writes/day) and leave KV for config and the embedding cache. I will ask before moving them. |
| F4 | **Workflows: 1,024 steps per Workflow on Free.** | The PRD estimates about 350 steps for 50 invoices, but retries and per-PO steps add to it. | T-18. Batches of about 50 should fit. |
| F5 | **R2: payment method not stated.** | The R2 pricing page lists free amounts but says nothing about a card. Cloudflare has asked for a payment method to enable R2 before. If it does, R2 breaks your no-card rule. | Now, at step 2. If R2 asks for a card, stop. The options are D1 BLOB storage (500 MB cap) or a smaller sample set; I will write up the trade-offs. |
| F6 | **Rate-limit binding on Free: not stated.** | Used on `/v1/batches/sample` and `/v1/ask`. | T-15. Fallback is a counter in a Durable Object. |
| F7 | **Workers AI: 10,000 Neurons/day is shared.** | Embeddings and the gpt-oss-20b fallback draw from the same pool. A failed call after the limit is an error, not a slowdown. | T-17 and T-20. Embeddings are cached in KV by text hash so we never embed the same text twice. |
| F8 | **D1: 5 million rows read/day, 500 MB per database.** | Metrics queries that scan tables, and running totals computed by summing earlier invoices, read many rows. | T-19 and T-23. Keep the indexes in the PRD. |
| F9 | **Workers CPU limit on Durable Objects is unclear.** | The Durable Objects page says 30 seconds by default and defers to the Workers page, which says 10 ms on Free. | T-18. |
| F10 | **Workers Logs and Logpush limits on Free: not checked.** | `observability` is enabled in `wrangler.jsonc`. | T-02. |
| F11 | **AI Gateway logs for gateways created after 2026-09-24** use Workers Logs limits, which I did not read. | Your new gateway falls in this group. | T-02. |

## 8. Gemini free tier (outside Cloudflare)

Limits from your AI Studio project (per project, RPD resets at midnight Pacific): `gemini-3.5-flash-lite`
15 RPM, 250K TPM, 500 RPD; `gemini-3.8-flash` 5 RPM, 250K TPM, 20 RPD. They live in
`apps/api/config/models.default.json`, not in code. Free-tier content may be used by Google, so only
synthetic data ever goes through it.
