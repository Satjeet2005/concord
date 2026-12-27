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
Staging sample batch (40 documents, 14 invoices, explain limit 12), every instance logged a `subreq` line:

| Stage | Instances | Max external | Max service | Max per step (ext + svc) | Over budget |
| --- | --- | --- | --- | --- | --- |
| ingest | 33 logged of 40 | 6 | 34 | 13 | 0 |
| match | 8 | 0 | 30 | 20 | 0 |
| explain | 11 | 12 | 49 | 31 | 0 |

Summed over the 52 logged instances: 65 external and 1,069 service subrequests. One instance holding the whole batch would have gone over both Free-plan limits (50 and 1,000), which is what happened to the first run. The failed run also showed the scope: steps that started after the budget was spent failed on their first query, so the budget is per instance, not per step. I did not reproduce it with a deliberate probe: the failed run and these sums are the evidence.

## Gateway cache
Without a TTL header the gateway keeps an entry about 5 minutes, so a repeat of the first batch a day later got no hits. `googleModel` now sends `cf-aig-cache-ttl: 3600` (`CACHE_TTL_SECONDS`).

## Exception agent on the real model (first run, prompt v1)
11 invoices explained by the model: 8 verified (5 needed the retry), 3 fell back to templates plus `AGENT_UNVERIFIED` (27%, gate is under 10%). Causes from the logged checks: citations with a `kind` but no key (clauseId or invoiceId missing), and a citation of the invoice a DUPLICATE_INVOICE fact names, which the check did not allow (fixed: facts' invoice ids are citable). The model also called tools freely: 12 agent calls cost about 56 provider requests. Prompt `agent.exception@v2` spells out every citation shape and says not to call tools unless a fact is missing. Not yet run on the real model.
