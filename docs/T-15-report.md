# T-15 report

**Done when:** US-01 and US-02 pass as integration tests. Met locally: 17 integration tests in `apps/api/test/batches.test.ts` run the real app on a local D1. Merged and pushed (`8adc832`). Two staging checks are not met; they are below.

## What changed

- **Routes:** `POST /v1/batches`, `PUT /v1/batches/:id/files`, `POST /v1/batches/:id/start`, `GET /v1/batches/:id`, `POST /v1/batches/sample`, and `PUT /v1/samples` (CI token, loads the sample PDFs).
- **Support code:**
  - **Contracts:** `packages/contracts/src/batches.ts`.
  - **Auth:** user-token middleware in `auth.ts`.
  - **Rate limit:** `rate-limit.ts`.
  - **Upload body cap:** `storage/read-limited.ts`.
  - **Scripts:** `scripts/load-samples.ts` and `scripts/check-blob-limit.ts`.
- **Upload:**
  - **Limits:** accepts exactly 1,900,000 bytes and refuses 1,900,001 with `PAYLOAD_TOO_LARGE` naming both sizes. An oversized or length-less body is never buffered whole, and a declared `Content-Length` over the limit is refused without reading the body.
  - **Content checks:** `%PDF-` magic and content type are enforced.
  - **Dedupe and cap:** duplicates within a batch return `deduped: true`; the 51st file gets 409.
  - **Ids:** document ids are deterministic, so a retried upload adds no rows.
- **Start:** idempotent, one Workflow instance per batch (id = batch id), and 409 if the batch is empty.
- **Sample:** documents point at the `samples/` rows with no copy. Other tests cover the rate limit with a fake binding, a Workflow failure leaving the batch unstarted, 401 on every protected route, and filename cleaning.
- **Mutation check:** 9 mutants, 8 caught, 1 equivalent. One test was added because of it.
- **Docs:** your hold-expiry and waiver decisions are in PRD routing, T-18 and T-22, and decision 0021. Decision 0022 and the Decisions log row cover T-15.
- **Checks:** `pnpm check` passes with 492 tests, `uv run pytest` 180 pass, ruff clean. `ci` is green on `e2d96b5`.

## Staging

- **Deploy:** version `650ad9ca-f3d9-4a9f-91bb-37753660d45b`. `/v1/health` is 200, and `POST /v1/batches` and `GET /v1/batches/x` return 401 without a token.
- **F6, rate limit: failed.**
  - 12 sequential and 40 parallel calls to `/v1/batches/sample` never returned 429, against a limit of 10 per minute. They all returned 409 because no samples are loaded.
  - The middleware works in tests with a fake binding, so the real binding is either not counting on this plan or too loose to rely on. This is recorded in `docs/setup-cloudflare.md`.
- **F14, 1.9 MB blob: not run.** It needs your clerk token, so I wrote `scripts/check-blob-limit.ts` for you to run:

  ```
  node --env-file=.env --import tsx scripts/check-blob-limit.ts
  ```

  It uploads 1,900,000 and 1,900,001 bytes, expects 201 and 413, and prints the document id and SHA-256. To compare the stored row I need your OK for this read-only remote command:

  ```
  wrangler d1 execute concord-staging-db --env staging --remote --command "SELECT key, size, length(data) AS bytes, sha256 FROM blobs WHERE key = 'pdf/<docId>'"
  ```

## Vitest options

I haven't switched anything. These are the timings.

| Option | Measured | Trade-off |
| --- | --- | --- |
| **A. Keep `getPlatformProxy`** (current) | `batches.test.ts` takes 4.5 s inside the full run and about 6.7 s alone. Whole `pnpm check` is 10.3 s. | No new dependencies, and tests call the app with fake bindings. It does not run inside workerd, so it can't catch Workers-runtime differences (CPU limits, `cloudflare:workers` imports). |
| **B. Workers pool, vitest 4 pinned in `apps/api` only** | No number. Two spike attempts in a scratch dir failed at "The Workers runtime failed to start", so I stopped per the 2-attempt rule. | Tests run in workerd. It needs vitest 4 for `apps/api` against vitest 5.1.2 elsewhere, which means a second Vitest config. Pool 0.23.0 requires `vitest ^4.1.0`. |

**Recommendation:** keep A for now. Its cost is small and the staging checks cover the runtime. Revisit B at T-18, when the Workflow and Durable Object code need real workerd behaviour. I suspect the spike failed on my config rather than on the pool, but I haven't confirmed that.

## Decisions for you

1. **F6 fallback (before any sample is loaded).** I recommend a per-IP counter in D1, using the existing `model_usage` pattern: one indexed upsert per call, no new product. A Durable Object counter is the PRD fallback but adds a class. I'd rather not leave the public sample route unlimited. Until you choose, nothing is loaded, so the route only returns 409.
2. **Assumptions in 0022 to confirm:**
   - `POST /v1/batches/sample` is public.
   - Batch status `created` (stored as NULL) is the state before `/start`.
   - A duplicate upload returns 201 with `deduped: true`.
   - The 51st file gets 409.
   - Until T-18 the start route calls the Workflow directly, and the Workflow is still the placeholder, so a started batch on staging stays `processing`.
3. **Vitest:** A or B.

**Next:** T-16 (parse step), once you say go. I'd start by measuring CPU on the unpdf parse step (F1).
