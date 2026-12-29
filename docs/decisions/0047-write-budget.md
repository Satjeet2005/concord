# 0047: Write budget per sample batch (T-33)

Date: 2026-12-28

## Context
The free-plan Durable Object limit (100,000 rows written/day) was hit on 2026-12-28. Measured that UTC day: DO 102,303 rows, D1 212,354 rows written and 8.3M rows read. A replayed sample batch cost about 1,350 to 1,480 DO rows and about 2,700 D1 rows written, and about 112k D1 rows read.

## Sources found
- DO: `setState` on every progress event (2 rows each), one tracked Workflow row set per instance (about 10 rows), durable queue items (3 to 4 rows each), schedule insert and delete.
- D1 writes: `field_extractions` (about 1,580 of 1,640 rows in a 5-invoice test: each row is written 3 times, table row plus two autoindexes), plus `llm_calls` rows for replays.
- D1 reads: unindexed scans on `invoice_lines`, `grns`, `grn_lines`, `po_lines`, and `blobs LIKE`.

## Decision
- Live batch state is held in memory and broadcast; it is persisted at most every 2 s and at stage boundaries.
- Workflows launched by the BatchAgent are untracked (`RECONCILE.create` with the agent params); reports are collected and drained in one queue item per burst; one watchdog schedule per batch, cancelled on completion.
- Replays write no `llm_calls` rows.
- Migration 0005: `field_extractions` rebuilt `WITHOUT ROWID` with composite primary key (destructive rebuild; needs explicit OK for staging). 0006: lookup indexes (additive). 0007: `exceptions.explanation_source` (nullable column), which records why an explanation is a template.
- Sample cap: `batchesPerDay` 40 (first set to 50 from the estimate; measured cost made it 40, see below), counted by UTC day to match the limits' reset. Derivation at 60% of each limit: D1 writes 60k / ~1,150 = ~50 (about 22 without 0005); DO 60k / ~150 = ~400; D1 reads 3M / ~10k = ~300.
- Explain step retries a transient 429, then falls back to a template tagged `template:QUOTA`.

## Status
After-change numbers are estimates until measured on staging after the 05:30 IST reset. Staging deploy waits for that.

## T-26b estimate
About 24k D1 writes (24% of the limit), 2 to 5k DO rows, about 0.7M reads. Fits with headroom.

## Staging application of 0005 (2026-12-29)
The committed `0005` file copies every row (for fresh databases). On staging, a full copy would have cost about 54k D1 rows written, more than half of the daily limit, so the owner approved a filtered copy: only rows whose batch has `source = 'upload'` (5,597 rows, the T-26 evidence) were kept; the 48,031 sample-batch rows went with the old table (sample data is disposable, 24 h cleanup). It ran as `d1 execute --file` with `PRAGMA defer_foreign_keys=on` (no foreign keys touch the table), 5,628 rows written. Checks after: 5,597 rows, `WITHOUT ROWID`, one index (the primary key), empty `foreign_key_check`. Time-travel bookmark before the run: `00000041-00000010-00005150-d7bd40e1cf9d262d2b9afb0f7b2f4ddb`. 0005, 0006 and 0007 are recorded in `d1_migrations`.

## Measured on staging after deploy (2026-12-29, version 702aff27)
One sample batch, then five at once (Cloudflare GraphQL analytics, per batch): Durable Object rows written 255 and about 273 (before: about 1,400, so about 80% less; target under 300 met); D1 rows written about 1,408 and 1,406 (before: about 2,700); D1 rows read about 8k (before: about 112k). All six batches finished in 39 to 46 s, zero provider requests (`model_usage` unchanged at 393 for 2026-12-28 and nothing for today). The D1 figure is above the 1,150 estimate, so the cap follows the measurement: 60% of 100k = 60k / 1,406 = 42, set to 40 (56% of the daily D1 limit). The cap answers 429 `RATE_LIMITED` with scope `daily` and the usual message (tested with a temporary cap of 6).
