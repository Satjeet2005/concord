# 0052: The CI token draws on its own daily sample budget; public and internal share the 60% write rule

Date: 2027-01-02. Status: accepted (the user's decision), with one derived number for the user to confirm.

## Context

On 2027-01-02 the public sample cap (40 a day) was down to 1 left by 07:00 UTC. Most of the 39 batches were ours: the deploy E2E, the latency measurements and the soak runs all called `POST /v1/batches/sample` anonymously, like a visitor, so they spent slots meant for visitors.

Decision 0047 sets the free-plan write budget: one sample batch writes about 1,406 D1 rows, the free limit is 100,000 rows a day, and sample batches may use at most 60% of it: `floor(60000 / 1406) = 42` batches a day, public and internal together.

## Decision

1. `POST /v1/batches/sample` with `Authorization: Bearer <CI_TOKEN>` is an internal call. It takes a slot from its own counter (`sample:internal:day`, limit `config:limits` `sample.internalBatchesPerDay`, default 10). It never takes a public slot, and a refused internal call (scope `internal-daily`, 429) starts no batch and takes no public slot either. Any other bearer (a user token, garbage) is treated as a public caller; a public caller cannot reach the internal budget. The per-IP limit still applies to both.
2. The public limit and the internal limit together must fit the 60% rule: `sample.batchesPerDay + sample.internalBatchesPerDay <= 42`. `scripts/push-config.ts` refuses to write a `config:limits` that breaks it (and says what the total is), and a test pins the committed default.
3. Committed default: public 32 + internal 10 = 42. **32 is my derivation** (42 - 10), not a number the user gave; the previous public value was 40, which on its own was already 95% of the 60% budget and left nothing for internal use.
4. The deploy E2E (`scripts/e2e-visitor.ts`) requires `CONCORD_CI_TOKEN`, sends it on the sample POST only, and exits 1 without it, so it can never spend a public slot by accident. `deploy:staging` runs `--preflight` (environment check only) before the upload, and the E2E itself loads `.env` with `node --env-file=.env`. Measurement scripts do the same.
5. Contracts 1.5.0 (additive): `config.ts` gains `sample.internalBatchesPerDay` (default 10, so an older KV value without it still parses). The contracts freeze test is updated to 1.5.0 and the new schema hash. No tag is created without the user's OK.

## Consequences

The anonymous public path of the sample POST is no longer exercised by the E2E; the unit tests cover it (daily cap, scope `daily`, per-IP limit, internal calls leaving the public counter alone). The public cap today (counter 39) stays used up until 00:00 UTC: the counter is not reset, because it protects today's D1 write budget (39 batches is about 55,000 of the 60,000 rows). A call refused on the internal cap says so in the message, so a measurement run that hits it is not mistaken for a visitor outage.
