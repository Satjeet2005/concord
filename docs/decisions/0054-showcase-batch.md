# 0054: The showcase batch: the demo never dead-ends

Date: 2027-01-02. Status: accepted (PRD amendment, approved by the user the same day; the 429 body, limits, replay and Ask points were settled by the user in the same turn).

## Context

When the day's public sample cap is used up, a visitor gets a 429 and nothing to look at. The demo must never dead-end.

## Decision

1. **One showcase batch**: a permanent, pre-reconciled sample batch (an ordinary `source = 'sample'` row in `batches`, listed in the new `showcase` table, see 7), created once by `scripts/create-showcase.ts` (it calls `POST /v1/showcase` with the CI token: one slot of the internal daily budget, decision 0052, never a public one; a second call is 409 with the existing id). It runs through the normal pipeline and the recorded model answers, so it costs no provider request. `GET /v1/showcase` names it (`{ batchId, status }`).
2. **Public, read-only GET routes, no token**, per-IP limit 120 a minute (the `public:ip` scope the eval routes use, `publicIpLimit`): `/v1/showcase/batches/{id}`, `/batches/{id}/invoices`, `/invoices/{id}`, `/documents/{id}/pdf`, `/metrics/summary`. They are the existing routers mounted again under `/v1/showcase`, behind a guard that admits only those GET paths and sets a reader bound to the showcase batch (`showcase: true`, set by the mount and impossible to send), so the handlers answer for that batch and 404 for any other id; Impact is forced to it. Exceptions are part of the invoice detail, as for every caller (there is no exceptions list route for anyone). Anything else under the mount is refused: a write or Ask with 403, an unlisted GET with 404.
3. **No writes, ever.** Decisions, reprocess, field fixes, file upload and start on the showcase answer 403 (`FORBIDDEN_ROLE`, "The showcase is read-only.") from the normal routes too, whoever asks and whatever token; with no token they are still 401. A read does not write either: the hold-expiry sweep skips showcase batches (on read, on a list, on GRN or masters import), so an invoice held for a receipt stays as it was finished. The UI simulates decisions locally. Ask on the showcase is refused (visitors there have no token; the UI disables it).
4. **The daily-cap 429** of `POST /v1/batches/sample` carries top-level `resetsAt` (ISO time of the next 00:00 UTC) and `showcaseBatchId` (once it exists), and `Retry-After` is the real seconds until the reset (it was a fixed 3600). Both scopes (`daily`, `internal-daily`) say it. `SampleCapProblem` in the contracts.
5. **Isolation and cleanup.** The showcase is its own scope like a sample batch (`isSampleBatch`, `sameScope`: group keys carry the batch id, real uploads never see it and it never sees them); the watchdog treats it as a sample. The cleanup cron skips any batch listed in `showcase` (`id NOT IN (SELECT batch_id FROM showcase)`), so it never deletes the showcase or its rows; the shared extraction rows (decision 0053) survive too.
6. **No replay events** for now (the user's call).
7. **Migration 0009 is additive: a `showcase` table, not a new `source` value.** The first design widened the `batches.source` check to accept `'showcase'`. SQLite cannot alter a CHECK, so that meant rebuilding `batches` and, because `documents` references it, `documents` too (dropping a parent that still has children fails even with deferred foreign keys). The user rejected rebuilding two central tables for one label and it never ran on staging. Instead:

   ```sql
   CREATE TABLE `showcase` (
   	`batch_id` text PRIMARY KEY NOT NULL,
   	`created_at` integer NOT NULL,
   	FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`) ON UPDATE no action ON DELETE no action
   );
   ```

   The showcase batch keeps `source = 'sample'`. Every showcase guard asks the table, not the column: the read-route guard (`showcaseBatch`), the write and Ask refusals (`isShowcaseBatch`), the cleanup exclusion, the hold-sweep skip, and `showcaseBatchId` in the 429. **At most one row**: `registerShowcase` is one `INSERT ... SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM showcase)` (two callers at once cannot both succeed), `POST /v1/showcase` answers 409 with the existing id, and `scripts/create-showcase.ts` asks `GET /v1/showcase` first and stops when one exists. Because the batch is a plain sample, the scope code (`isSampleBatch`, `sameScope`), the watchdog and the shared-extraction sources (`SHARED_SOURCES = ['sample']`) needed no change.
8. Contracts 1.6.0 (additive): `ShowcaseInfo`, `SampleCapProblem`, the routes above. **`Batch.source` stays `upload | sample`** and the showcase batch is a `sample` in the database too, so no mapping is involved. The typed client's `AppType` gains the mounted routes.

## Consequences

The E2E checks the showcase when it exists (reads with no token, a decision refused, the normal batch route still 401) and skips those steps with a note before it is created. Tests: readable with no token and only the showcase (another sample, an upload and their invoices and PDFs are 404); never writable (every write and Ask under the mount, every registered mirror route, the normal write routes with a CFO token, a manager token and a visitor token; no row changes); a read changes nothing; the sweep leaves an expired hold alone (and reroutes the same invoice in a sample batch); cleanup keeps it; creation (CI token, internal slot, once, budget refusal); at most one row in `showcase` (a second create is 409, `registerShowcase` refuses a second batch, the table's primary key and foreign key hold); the 429 body and `Retry-After` including the last second. Mutation checks (guard allows writes, reader not bound to the batch, any GET readable, each write guard removed, sweep exclusion removed, cleanup ignoring the table, fixed `Retry-After`, 429 without `showcaseBatchId`, `registerShowcase` without `NOT EXISTS`, create without the existing check, creation on a public slot, the reader ignoring the table) are run against the table version.
