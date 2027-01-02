# 0049: Impact for visitors, Evals public

Date: 2026-12-30. Status: accepted (the user's decision, after the UI session's report).

## Context

The UI's Impact page calls `GET /v1/metrics/summary` (with `batchId` when it has a batch, else everything) and its Evals page calls `GET /v1/eval-runs` and `/:id`. Both needed a user token, so an anonymous visitor got 403 on both. Staging's `eval_runs` table was empty: the committed reports (dev baseline, T-26, T-26b, the T-35 re-score) had never been loaded, and a CI pull-request run would have looked like a headline result.

## Decision

1. `GET /v1/metrics/summary` accepts a visitor token and ignores any `batchId` or window in the request: the figures are always the token's own sample batch. Normal tokens keep `?batchId` or the window.
2. `GET /v1/eval-runs` and `/:id` need no token, are read-only, and have a per-IP per-minute limit (the visitor `perTokenPerMinute` size, scope `public:ip`).
3. `EvalRunListItem` gains `kind`, `heldOut`, `label`, `note` (contracts 1.4.0, additive). They are stored in the run's `metrics` JSON (no column, so no `ALTER`). A run with none of them, which is every run CI posts, reads as `ci-pr`. The list leaves `ci-pr` runs out and sorts held-out, post-fix re-score, retired held-out, dev baseline. A run id still resolves.
4. The four headline runs come from the committed reports through `apps/api/src/evals/backfill.ts` and `scripts/backfill-eval-runs.ts` (SQL only, `INSERT OR IGNORE`, deterministic ids `ev_dev_baseline`, `ev_t26_test`, `ev_t26b_heldout`, `ev_t26b_postfix`). Dev and T-26 have no per-case rows in the repo, so their case counts are stored in the JSON (`summary`) and read from there. Their false-approval rate is 0 of 160 (dev) and 1 of 49 problem invoices (T-26, from `docs/evals/t26-test-split.md`). Line-match F1 is null where no committed file states it. The reports do not record the model, so `models` is `["not recorded"]`. The dev and T-26 passed counts are derived (route accuracy times invoices) and say so in their notes.

## Consequences

The rows were inserted into staging only after the user saw them. Reading eval runs is no longer tied to a user, so nothing in `eval_runs` may be private. A CI pull-request run is invisible in the list; its id still works.
