# 0052: The CI token draws on its own daily sample budget; public and internal share the 60% write rule

Date: 2027-01-02. Status: accepted (the user's decision). The split was first 32 + 10 (my derivation), then set by the user to 36 + 6 the same day.

## Context

On 2027-01-02 the public sample cap (40 a day) was nearly used by 07:00 UTC (the stored counter read 34 at 06:45 UTC, and the `batches` table agreed). Most of those batches were ours: the deploy E2E, the latency measurements and the soak runs all called `POST /v1/batches/sample` anonymously, like a visitor, so they spent slots meant for visitors.

Decision 0047 sets the free-plan write budget: one sample batch writes about 1,406 D1 rows, the free limit is 100,000 rows a day, and sample batches may use at most 60% of it: `floor(60000 / 1406) = 42` batches a day, public and internal together.

## Decision

1. `POST /v1/batches/sample` with `Authorization: Bearer <CI_TOKEN>` is an internal call. It takes a slot from its own counter (`sample:internal:day`, limit `config:limits` `sample.internalBatchesPerDay`, default 6). It never takes a public slot, and a refused internal call (scope `internal-daily`, 429) starts no batch and takes no public slot either. Any other bearer (a user token, garbage) is treated as a public caller; a public caller cannot reach the internal budget. The per-IP limit still applies to both.
2. The public limit and the internal limit together must fit the 60% rule: `sample.batchesPerDay + sample.internalBatchesPerDay <= 42`. `scripts/push-config.ts` refuses to write a `config:limits` that breaks it (and says what the total is), and a test pins the committed default.
3. Committed default and `config:limits` on staging: public 36 + internal 6 = 42 (the user's split; the first cut was 32 + 10, and the previous public value was 40, which alone was already 95% of the 60% budget). The schema default for a missing `internalBatchesPerDay` is 6, so a KV value that predates the field still fits the budget with public 36.
4. The deploy E2E (`scripts/e2e-visitor.ts`) requires `CONCORD_CI_TOKEN`, sends it on the sample POST only, and exits 1 without it, so it can never spend a public slot by accident. `deploy:staging` runs `--preflight` (environment check only) before the upload, and the E2E itself loads `.env` with `node --env-file=.env`. Measurement scripts do the same. Internal runs are for the deploy E2E only (the user's rule, 2027-01-02: at most 2 internal runs that day, and only for a deploy E2E). After the POST the E2E uses only the visitor token the answer carries: `api()` throws if the CI token is sent on anything but the sample POST, a step checks the token is `vis_...` and not the CI token, and the WebSocket subprotocol is built from the visitor token. A unit test checks that an internal POST answers with a `vis_` token bound to the new batch (reads it, 404 on another batch, 403 on creating a batch).
5. Contracts 1.5.0 (additive): `config.ts` gains `sample.internalBatchesPerDay` (default 6, so an older KV value without it still parses and still fits the budget). The contracts freeze test is updated to 1.5.0 and the new schema hash. No tag is created without the user's OK.

## Consequences

The anonymous public path of the sample POST is no longer exercised by the E2E; the unit tests cover it (daily cap, scope `daily`, per-IP limit, internal calls leaving the public counter alone). The counter is never reset by hand, because it protects the day's D1 write budget (34 public batches plus the first internal one is about 49,000 of the 60,000 rows). On 2027-01-02, with the counter at 34, the 36 cap leaves 2 public slots for the rest of the day. A call refused on the internal cap says so in the message, so a measurement run that hits it is not mistaken for a visitor outage.
