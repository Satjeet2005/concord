# 0050: the sample POST answers first, the batch starts in the background

Date: 2026-12-30 (measured on staging 2027-01-02). Status: accepted (the user's request).

## Context

`POST /v1/batches/sample` took 21 to 23 s before the UI could open Live. `Server-Timing` on staging (5 runs) put almost all of it in the agent's start: 40 Workflow instances launched one after another, about 0.5 s each (`agent_orch_start` 20.2 to 21.5 s). Reading the sample rows, the daily cap, the batch insert and the 40 document rows together were about 100 ms; resolving the BatchAgent stub 0.5 to 0.6 s; the visitor token's KV write about 0.35 s.

## Decision

1. The request does only what the answer needs: the existence check on the sample files, the daily cap, the batch row (already `processing`, `workflow_id` set) and the visitor token (written in parallel with the row). Then it answers 202.
2. The rest runs after the answer: the route calls the sample starter inside `executionCtx.waitUntil`. The Worker entry's starter resolves the BatchAgent and calls `startSample`, which only records a job on the Agent's durable queue (retried, up to 5 attempts). The job, `beginSample`, creates the document rows (`createSampleDocuments`: deterministic ids, conflicts ignored, so a retry ends in the same rows; it also writes `doc_count`) and then runs the same `start` as any batch (state, Workflow launches, refresh, watchdog).
3. If the starter throws, the batch is marked `failed` (only if still `processing`), so a visitor sees that instead of an empty Live. The daily slot stays used.
4. Unchanged: replay isolation (it follows `source = 'sample'`), the caps, the token (24 h, hashed in KV, bound to the batch). Without an execution context (a test calling the app) the start is awaited before the answer.
5. `Server-Timing` stays on the response (durations only). The visitor E2E asserts the POST answers within 1.5 s.

## Consequences

Live opens at once and the documents arrive as the launches go out. For the first second or so the batch's agent has not started, so a socket opened straight after the answer can see state `idle` with no documents; the REST batch already says `processing` with zero documents. The launches are still sequential, so the batch's wall clock is unchanged unless the launch step is made concurrent (not done here).
