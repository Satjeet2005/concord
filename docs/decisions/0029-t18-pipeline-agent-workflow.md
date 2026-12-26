# 0029. T-18 pipeline, BatchAgent and ReconcileWorkflow

Date: 2026-12-26 · Status: accepted (speed mode, no ask needed: every dependency is on the Approved stack)

## What was built

- `apps/api/src/pipeline/`: the logic, with no Cloudflare imports so it runs in Node tests: `steps.ts` (`parseStep`, `classifyStep`, `extractStep`, `failStep`, `sweepHolds`), `runner.ts` (`reconcileBatch`), `store.ts` (upserts), `env-deps.ts` (bindings to dependencies).
- `src/workflow/reconcile-workflow.ts`: an `AgentWorkflow` that maps the pipeline's `StepRunner` onto `step.do` (LLM steps: 3 retries, exponential, 2 min; pure: 1 retry) and its events onto `reportProgress`.
- `src/agent/batch-agent.ts`: an Agents SDK `Agent` with `BatchState` (small: counts and per-document steps). `onWorkflowProgress` sets, never increments, recounts and broadcasts the event.
- Event schema v1 in `packages/contracts/src/events.ts` (`ConcordEvent`, `BatchState`, `StepName`).
- Dependency: `agents@0.38.1` (Approved stack). `pnpm-workspace.yaml` marks its transitive `core-js-pure` build script as not allowed.

## Decisions

1. **Parse runs before classify**, not after (the PRD lists classify first). Classify reads page-1 text, which needs the parse; running it first would parse every PDF twice, and parse is the CPU-heavy step. A document that cannot be parsed fails with the parser's reason whatever its kind.
2. **`ground` is not its own Workflow step.** `extractInvoice` grounds and repairs inside the `extract` step, because the repair call needs the grounding result; splitting them would persist the model's raw answer for nothing. A `ground` event is still sent for the UI.
3. **Failure reason table.** The PRD `invoices` table has no column for why an invoice is `failed`, so `invoice_failures` (migration `0002_invoice_failures.sql`, additive) holds one upserted row per invoice.
4. **Expected failures return `{ failed }`; a step that throws on every attempt is mapped by the runner.** A CPU-limit error becomes `PARSE_CPU_LIMIT` only after the parse step's retries are used up and only for the parse step; anything else is `STEP_FAILED`. An unclassifiable document is `UNKNOWN_DOCUMENT`. If the classify model is unavailable the document is treated as an invoice (confidence 0.3) rather than dropped.
5. **Hold sweep.** `sweepHolds` re-routes every `on_hold` invoice whose hold ran out, using `route()`. The hold counts from the Pacific date the invoice row was created (there is no hold column). It runs at the start of each batch and after a masters import that carries GRNs. A second run finds nothing. The re-match of `on_hold` invoices when a GRN arrives is T-19/`POST /v1/grns`.
6. **Start path.** `POST /v1/batches/:id/start` calls the BatchAgent (`getAgentByName`), which calls `runWorkflow('RECONCILE', ..., { id: batchId })`. The route reads the starter from a hook (`setBatchStarter`) set in `src/index.ts`, so tests, which cannot import `cloudflare:workers`, keep the direct `RECONCILE.create` default.
7. **Agent WebSocket auth.** `/agents/batch-agent/:batchId` needs a valid demo token. A browser WebSocket cannot set headers, so `?token=` is accepted on connect (a header also works). The token is in the URL and so may appear in request logs; acceptable for demo tokens (decision 0005), revisit with real auth.
8. **Secrets the pipeline needs** (set with `wrangler secret put`, not set by me): `GOOGLE_GENERATIVE_AI_API_KEY`, `AI_GATEWAY_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. Without them `resolve` returns null and the extract step throws `ALL_MODELS_UNAVAILABLE`-style errors; classify falls back as in 4.

## Not covered here

- The gateway cache check (second run of the sample batch: cache hits, no new `model_usage` requests) needs a real model run. The sample batch is more than 50 requests' worth on a cold cache, so it waits for your OK and the three secrets. The report will state the TTL then.
- Validate, match, route and explain are T-19 and later; invoices stop at `extracted`.
