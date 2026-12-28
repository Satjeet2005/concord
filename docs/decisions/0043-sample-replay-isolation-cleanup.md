# 0043: sample batches replay recorded responses, run isolated and expire (2026-12-28)

## Context

A sample batch costs about 50 provider requests of a 500 a day free quota, so a public demo could be
used up by a few visitors, and two sample batches in a row saw each other (the second reported the first
as duplicates). The sample is deterministic data; it does not need a live model.

## Options

1. Keep gateway caching. It only helps the second identical request inside the cache TTL, and a prompt
   change, an agent answer or an expired entry goes live again.
2. Recorded responses, keyed by document hash (chosen).
3. Hard-code sample results. Rejected: it would bypass the pipeline the demo exists to show.

## Decision

Replay as written in the PRD amendment: keyed by `docSha256|prompt@version|model|kind`, answered inside
`callLlm` (so every call site gets it), logged with `source = 'replay'`, outside the throttle, the batch
budget and `model_usage`. A miss runs live with a warning and records itself. The agent's answers carry
batch-specific ids, so exception ids become `@exc:{code}|{subject}` and invoice ids `@inv:{sha256 of the
document}` when stored and are put back from the current batch when replayed; the ids its tools returned
travel with the record so the citation check still sees them. Only answers that passed `verifyAgent` are
recorded.

**Deviation from the amendment's wording ("a replay table").** The recordings live in D1
(`llm_recordings`) for capture, and are exported into `apps/api/config/replay/recordings.json`, which the
Worker bundles and reads second. A table alone would be empty in every new environment and could not be
checked in CI; the bundled file can (`replay-coverage.test.ts`, `scripts/check-replay.ts`). Cost: a
re-record and a commit when a prompt or the extract model changes, which is the point of the check.

Isolation: group keys carry `~{batchId}` for a sample batch; `matchGroup` and the agent's earlier-invoice
query filter on the same scope (`pipeline/scope.ts`). Real groups exclude all sample batches. Cleanup is a
cron (`scheduled`) with a 24 h TTL. The daily sample cap is 300 and the per-IP minute limit stays; the
config schema is unchanged, only the default.

`llm_calls` also gains `attempts` (provider requests including 429 retries) and `steps` (the agent's tool
loop), so a request breakdown is exact for successful calls (migration 0004, additive columns with
defaults).

## Consequences

A sample run after recording makes no provider request and no extra 429. Recordings must be refreshed when
the extraction prompt or the first extract model changes (the CI check fails until they are). A call that
falls back to live uses the quota and the batch budget as before. Sample invoices still appear in
`GET /v1/invoices` and the metrics windows that are not filtered by batch; separating them there is a
later decision.
