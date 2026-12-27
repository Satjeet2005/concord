# 0036. Per-batch request budget, pre-assembled agent context, prompt v3

Date: 2026-12-27. Follows decision 0035 and the user's hard request caps.

## Context
Two sample batches cost about 74 provider requests each (every tool step is a request) and took staging to 180, over the 150 cap. Prompt v1 used tools for facts the code already had.

## Decision
- `config:limits` gains `batch.geminiRequests` (default 80). `llm/budget.ts` `d1RequestGate` reserves one request in `request_counters` (scope `batch:gemini`, bucket = batch id) before each provider request with an atomic upsert, so parallel Workflow instances cannot overshoot. A gateway cache HIT is refunded. The daily cap in `model_usage` stays.
- At the cap: extraction and classification-dependent documents fail with `PROVIDER_QUOTA` (detail `BATCH_BUDGET`); classify keeps its fallback to `invoice`; explain steps store the deterministic template with reason BUDGET and no `AGENT_UNVERIFIED` marker.
- The agent prompt carries a `<context>` block built by code: PO lines, receipts per line, vendor (bank masked), the text of each rule's source clause (`VectorStore.getByIds`) and, for `DUPLICATE_INVOICE`, the original invoice. Numbers allowed in summaries stay facts and invoice values.
- `AGENT_MAX_STEPS = 3` (answer plus at most two tool steps). Prompt `agent.exception@v3` builds on v2's citation rules and says to use tools only for missing facts. Target: about 1 request per exception invoice plus one retry.

## API contract note
`LimitsConfig` gains `batch` with a default, so existing stored configs still parse. `VectorStore` gains `getByIds` (internal interface).
