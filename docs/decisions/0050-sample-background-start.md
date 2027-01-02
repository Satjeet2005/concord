# 0050: the sample POST answers first, the batch starts in the background

Date: 2027-01-02 (measured on staging the same day). Status: accepted (the user's request).

## Context

`POST /v1/batches/sample` took 21 to 23 s before the UI could open Live. `Server-Timing` on staging (5 runs) put almost all of it in the agent's start: 40 Workflow instances launched one after another, about 0.5 s each (`agent_orch_start` 20.2 to 21.5 s). Reading the sample rows, the daily cap, the batch insert and the 40 document rows together were about 100 ms; resolving the BatchAgent stub 0.5 to 0.6 s; the visitor token's KV write about 0.35 s.

## Measured (staging, 5 runs each, 55 s apart, `curl` from the developer's machine)

| | Before | After |
| --- | --- | --- |
| Server time, `Server-Timing` total (handler only) | 21.3 to 23.0 s | 0.37 to 0.45 s |
| Server time from the request arriving (limit middleware included; second set of 5 runs, median in brackets) | not measured | 0.38 to 0.78 s (0.61 s) |
| Client time to the 202 | 22.6 to 24.6 s | 1.1 to 2.6 s |
| Batch wall clock, created to done (p50, min to max) | 39.2 s (37.2 to 41.2) | 40.7 s (36.8 to 43.8) |

The client figure carries a network floor of about 1 s on that machine: `GET /v1/health`, which reads nothing, took 0.6 to 1.4 s (TCP connect 0.2 to 0.6 s). Server time is about 0.4 s when KV and D1 are quick and up to 0.8 s when they are not: the KV token write is 0.35 to 0.42 s in most runs (0.07 to 0.10 s in some), the per-IP limit (a KV read and a D1 write) 15 to 260 ms, and each D1 call 10 to 150 ms. That is near the 500 ms target, not always inside it; the token write is the floor while tokens live in KV (decision 0048). The client's wait is the network plus that. The wall clock did not change: the launches are still one after another, only later.

## Decision

1. The request does only what the answer needs: the existence check on the sample files, the daily cap, the batch row (already `processing`, `workflow_id` set) and the visitor token (written in parallel with the row). Then it answers 202.
2. The rest runs after the answer: the route calls the sample starter inside `executionCtx.waitUntil`. The Worker entry's starter resolves the BatchAgent and calls `startSample`, which only records a job on the Agent's durable queue (retried, up to 5 attempts). The job, `beginSample`, creates the document rows (`createSampleDocuments`: deterministic ids, conflicts ignored, so a retry ends in the same rows; it also writes `doc_count`) and then runs the same `start` as any batch (state, Workflow launches, refresh, watchdog).
3. If the starter throws, the batch is marked `failed` (only if still `processing`), so a visitor sees that instead of an empty Live. The daily slot stays used.
4. Unchanged: replay isolation (it follows `source = 'sample'`), the caps, the token (24 h, hashed in KV, bound to the batch). Without an execution context (a test calling the app) the start is awaited before the answer.
5. `Server-Timing` stays on the response (durations only, from the moment the request reaches the handler chain, the per-IP limit included). The visitor E2E asserts the server's own total is under 1 s and the client's wait is under 1.5 s net of a `/v1/health` round trip measured just before, so a slow link does not fail it while a return of the synchronous launches would.

## Consequences

Live opens at once and the documents arrive as the launches go out. For the first second or so the batch's agent has not started, so a socket opened straight after the answer can see state `idle` with no documents; the REST batch already says `processing` with zero documents. The launches are still sequential (about 20 s of the batch's 40), so the wall clock is unchanged; launching with a small concurrency would cut most of that and is a separate decision (it changes the order instances start in, for uploads too).
