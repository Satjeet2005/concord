# 0038. T-23: Ask, metrics summary, eval runs

Date: 2026-12-27.

## Decisions
- **Ask is checked before it is shown.** `callLlm` (purpose `ask`, prompt `ask.ledger@v1`, JSON mode, 5 steps) calls four read-only tools (`find_invoices`, `count_exceptions`, `summarize_by_vendor`, `get_invoice`). `verifyAsk` in core requires every figure in the answer to appear in a tool result the answer cites, and every citation to name a row or id that result contains. One retry with the failed checks; then the answer is withheld (`verified: false`). Streaming is of the checked text (word pieces, then a `data-citations` part), not of raw model tokens, so an unchecked figure is never on screen. 4 of 4 mutants killed.
- **No arithmetic by the model.** Tools return counts and totals already summed, money as rupee strings from integer paise, and filters are a whitelist (status, vendor name, code, invoice date range, batch). SELECT only, at most 100 rows. A `batchId` in the request overrides any batch the model asks for.
- **Metrics.** Definitions are in the PRD (T-23 metric definitions). Latency excludes invoices a person touched because `updated_at` moves with a decision; the sample size is returned.
- **Eval runs.** Stored in the existing `eval_runs` and `eval_case_results` tables (no migration). `failureStage` rides inside the `actual` JSON because a column is an ALTER; the runner does not set it until T-26. The gate table is `EVAL_METRICS` in `packages/contracts`; the API recomputes `passed`. A run passes only if all seven gated metrics were reported and passed. The runner gained per-code precision, `case_results` and `--post`.
- **Rate limit.** `config:limits.ask.perIpPerMinute` (default 6), same counter table as the sample route.

## U-GAPS.md, checked against the PRD
- Done: `MetricsSummary`, `EvalRun` and `EvalRunListItem`, `InvoiceDetail`, `MatchStatus`, `ScoreParts` exported from contracts; `sort` values defined (`amountAtRisk`, `updatedAt`, `total`, `invoiceDate`, each with `-`); auto-approval vs person: `InvoiceListItem.autoApproved` (the PRD records `system:policy` decisions).
- Not in the PRD, so not built, for you to decide: per-document match dots on the list item (INV, PO, RCV); a read endpoint for the approval tiers (the PRD has `PUT /v1/config/policy` only); the duplicate diff's paid dates and original bank, GRN and line count; per-check results on the review screen.
