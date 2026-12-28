# T-26: test-split run (2026-12-28)

Staging, `evals --split test --ci`, 107 invoices in 80 cases, prompts `extract.invoice@v4` and `agent.exception@v4`, code frozen from main at the time (no tuning on this split; the only changes made during the run were to the eval runner itself, listed below). Raw results: `evals/baseline/test.json` (same shape as `dev.json`, plus a `completedOnly` view). Run reports and the per-invoice state are in `evals/reports/` (not committed).

**Result: T-26 FAILED.** The gates for false approvals (1, must be 0), exception recall (0.940 vs 0.95), minimum recall by code (0.750 vs 0.85) and field accuracy (0.931 vs 0.97) were missed on all 107 invoices. Why: 8 invoices never completed because the provider answered 429 (`PROVIDER_QUOTA`), and one of them was the original of a planted duplicate, which then went `ready`; three more misses are real rule or extraction errors (listed below). Nothing was fixed or re-run on this split, and this result stays in the repo as the record of the first test-split run (T-26 v1). Its replacement is T-26b on a fresh split, after the causes are fixed.

**Scorer fix made after seeing output.** The eval runner's field scoring originally compared the API's camelCase field names with the labels' snake_case names and printed label text with normalised API values, so field accuracy first read 0.064 on the first 72 results. I changed the runner to map the names and compare canonical values (invoice-number rule, upper case without spaces, integer paise, an absent tax head counts as 0). That fix was written after I had seen the test-split output. It changes no threshold and no routing, but the fix was not made blind.

## Headline

| Metric | All 107 | The 99 that completed | Gate |
| --- | --- | --- | --- |
| False approvals (problem invoices approved as ready) | 1 of 49 (0.020) | 1 of 47 | must be 0: FAIL |
| Exception recall | 0.940 | 0.975 | >= 0.95: FAIL / pass |
| Exception precision | 0.963 | 0.963 | >= 0.85: pass |
| Min recall by code | 0.750 | 0.833 | >= 0.85: FAIL |
| Route accuracy | 0.897 | 0.970 | report |
| Field accuracy (14 header fields) | 0.931 | 0.996 | >= 0.97: FAIL / pass |
| Grounded rate (fields of ready invoices) | 1.000 | 1.000 | pass |
| Line-match F1 | 0.958 | 1.000 | report |

Not comparable one to one with `dev.json`: the dev baseline scores the offline path (extraction on the dev split, then core), with no provider rate limit, no agent and no pipeline. This run is end to end on staging.

## What missed, and why

- **8 invoices failed with `PROVIDER_QUOTA`** (c_0002, c_0005, c_0007, c_0009/2, c_0036, c_0070, c_0073/1, c_0078/1): Gemini answered 429 three times and the Workers AI fallback had no quota. This is the per-Workflow-instance throttle (batch-wide limit still to build). It costs 8 invoices of route accuracy, and every field of those 8 reads as missing (the field gate drops from 0.996 to 0.931 on this alone).
- **The one false approval, c_0073 invoice 2 (a planted duplicate), is a consequence of that**: its original, invoice 1, failed with `PROVIDER_QUOTA`, so there was nothing to duplicate and invoice 2 went `ready`. It counts as a false approval under the definition we use. A second reading (a duplicate cannot be seen when the original never loaded) does not make it acceptable: an invoice that depends on a failed one should not become `ready`. Proposed fix, not made: an invoice whose vendor-level history has a failed invoice in the same batch is held until that one is resolved, or the batch re-runs failed documents before routing (needs a decision).
- **c_0008** `FIELD_UNVERIFIED` raised, so `exception` instead of `on_hold` (expected `NO_RECEIPT` hold). Spurious code; route miss.
- **c_0078 invoice 2** `QTY_OVER_RECEIVED` missed (the `TAX_MATH_ERROR` was found).
- **c_0122** `GST_RATE_INVALID` and `TAX_MATH_ERROR` raised on a clean invoice (expected `ready`).
- Not scored as hits: `FIELD_UNVERIFIED` has precision 0.0 because the labels never expect it (it is an extraction-quality signal, not a planted injection).

Per code:

| Code | Recall | Precision |
| --- | --- | --- |
| BANK_CHANGED | 1.000 | 1.000 |
| DUPLICATE_INVOICE | 0.833 | 1.000 |
| FIELD_UNVERIFIED | n/a | 0.000 |
| GSTIN_INVALID | 1.000 | 1.000 |
| GST_RATE_INVALID | 1.000 | 0.857 |
| NO_PO | 1.000 | 1.000 |
| NO_RECEIPT | 1.000 | 1.000 |
| PRICE_VARIANCE | 1.000 | 1.000 |
| QTY_OVER_ORDERED | 1.000 | 1.000 |
| QTY_OVER_RECEIVED | 0.750 | 1.000 |
| TAX_MATH_ERROR | 1.000 | 0.857 |
| TAX_TYPE_MISMATCH | 0.833 | 1.000 |
| UNMATCHED_LINE | 0.833 | 1.000 |
| VENDOR_MISMATCH | 1.000 | 1.000 |

The recall misses by code: DUPLICATE_INVOICE (c_0073/2), TAX_TYPE_MISMATCH (c_0007) and UNMATCHED_LINE (c_0002) are each a `PROVIDER_QUOTA` failure; QTY_OVER_RECEIVED (3 of 4) is c_0007 (quota) and c_0078/2 (a real miss).

## Agent (explanations)

- 47 invoices ended `exception` or `on_hold`; 39 were explained by the agent (42 agent calls). 8 got template explanations; I have not found why for each one.
- Verified on the first try 36 (92.3%), retried once then verified 3 (7.7%), **fallback to template with `AGENT_UNVERIFIED`: 0 (0%)**, gate under 10%: pass. (From `llm_calls` rows per invoice and the absence of any `AGENT_UNVERIFIED` exception.)
- Citation coverage: 81 of 81 stored exceptions that carry an explanation have citations.

## Requests

- Provider requests counted by `model_usage` for the run: **316** (226 in the first 72 invoices, 90 in the last 35), against the planning estimate of 321 (3 per invoice): 2.95 per invoice (3.14, then 2.57). Cap set by you: 350 in total, never reached. Today's total after the run: 316 of 500, so 184 are left.
- Logical calls in `llm_calls` for the run: 24 classify, 100 extract, 5 extract repair, 42 agent = 171. The other 145 provider requests are 429 attempts (each counted) and tool-loop steps of the agent (up to 3 per agent call); `llm_calls` does not record steps or attempts, so I cannot split them exactly. A follow-up should log the attempt count on each row. Cache hits: none in this run (cache_hit 0 on all rows, first time these PDFs were sent).
- Eval-runner work during the run, all in `evals/` and none touching the API or prompts: `--batch-size`, request cap read from `model_usage`, per-batch timeout, user token, results saved per batch, `--score-batches`/`--resume`, and a scorer fix. The scorer originally compared camelCase API names with snake_case label names (field accuracy read 0.064); it now maps names and compares canonical values (invoice-number rule, upper case without spaces, integer paise, an absent tax head counts as 0). I wrote that fix after seeing the first 72 results, to repair names and formats, not to change any threshold, but you should know it was written after looking at test output.
- Incident: the first full run stopped after 226 requests because the cap probe lost the network and the runner exited without saving. The 72 finished invoices were recovered from staging with 0 requests (226 before, 226 after).
