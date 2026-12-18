# 0023. F6: D1 request counters and a daily cap on sample batches

Date: 2026-12-18 · Status: accepted (user instruction)

## Context

The Workers rate-limiting binding never returned a refusal on staging (12 sequential and 40 parallel calls against a limit of 10 a minute). The limiter was already the first step in the route, so the 409s came from the handler after it. Cloudflare describes the binding as per location and approximate. A per-IP limit also does not protect the Gemini free-tier quota (500 requests a day) from many visitors.

## Decision

- **D1 counters replace the binding.** Table `request_counters (scope, bucket, count, updated_at)`, primary key `(scope, bucket)`. One conditional upsert (`... DO UPDATE ... WHERE count < cap RETURNING count`) counts and checks in one statement, so parallel callers never take more than `cap` slots and a refused call does not raise the count. Migration `0001_request_counters.sql` is one `CREATE TABLE`.
- **Per IP:** scope `sample:ip:{ip}`, bucket = UTC minute, default 10.
- **Global daily cap:** scope `sample:day`, bucket = Pacific date (the day the Gemini quota resets), default 10 sample batches a day. A call uses a daily slot only when it will create a batch (not on the no-samples 409 and not when the per-IP limit refused it).
- **Config:** KV `config:limits`, default `apps/api/config/limits.default.json`, schema `LimitsConfig` in contracts. A missing or damaged KV value falls back to the default.
- **429 body** carries `scope: "ip"` or `"daily"` and a `Retry-After` header.
- **The `RATE_LIMITER` binding is removed** from `wrangler.jsonc`, `Env` and the binding test. `/v1/ask` gets the same per-IP limit at T-23.
- **Not done:** old counter rows are not pruned (a row per IP per minute of use; tiny at demo volume). Add a delete of rows older than a day if it ever matters.

## The real quota protection (checked at T-17)

Running the sample batch twice must give AI Gateway cache hits on the second run and add no `model_usage` requests. T-17's Done-when says so; the report states the gateway cache TTL and whether it covers a second run.
