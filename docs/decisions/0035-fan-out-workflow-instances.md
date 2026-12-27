# 0035: fan out Workflow instances instead of one per batch

Date: 2026-12-27

## Context
The first real sample batch (40 documents, 14 invoices) on staging errored with "Too many API requests by single Worker invocation". The 12 agent steps ran, then every later D1 call failed, including the first query of freshly retried steps. The Workflows documentation gives the Free plan 50 external and 1,000 Cloudflare-service subrequests per Workflow instance. A batch of up to 50 documents needs about 40 model calls for extraction alone, so one instance per batch cannot work on the Free plan (finding F15). This is a PRD deviation: the PRD said one ReconcileWorkflow per batch.

## Decision
- One `ReconcileWorkflow` instance per stage unit: `ingest-{docId}` (parse, classify, extract, ground), `match-{batchId}-{poKey}` per PO group, `explain-{invoiceId}` per exception invoice. Instance ids allow only letters, digits, `_` and `-`, so `po:x` becomes `po-x`. Ids are deterministic, so a retry or a double start finds the same instance. The class and binding keep their names (no new binding or migration).
- The BatchAgent orders the stages through `BatchOrchestrator` (`pipeline/orchestrator.ts`), which keeps its record (stage, pending ids, failed ids) in Durable Object storage: start every ingest instance, start match instances when every ingest instance has finished or failed, then explain instances, then finalise. A failed instance is recorded, a failed ingest leaves its document `failed`, and nothing else is blocked. Every method tolerates a repeated event; `resume()` re-runs an advance that was lost. The Workflows queue absorbs the Free-plan concurrency limit.
- `BatchState` counts and per-document state are rebuilt from D1 after each instance (`buildBatchState`), never incremented. Step events still stream to clients.
- The stage bodies live in `pipeline/stages.ts` and are shared with `reconcileBatch`, a single-process runner used by tests and local tools.
- Measurement: `SubrequestMeter` (`pipeline/meter.ts`) counts D1, KV, Workers AI, Vectorize and BatchAgent progress calls as service subrequests and `fetch` as external. Every step and every instance logs a `subreq` JSON line to the Worker logs, with `over: true` past the budget: under 40 external and 800 service per instance, under 40 in total per step.
- Reprocess (T-22) will use a new instance id with a version suffix, because an id cannot be started twice.

## Evidence on the limit's scope
In the failed instance, steps that began after the budget was spent failed on their first query, 0 seconds after starting, so the budget is shared across steps (per instance), not reset per step. See the measurement section below.

## Measurement
(filled in from the staging run)
