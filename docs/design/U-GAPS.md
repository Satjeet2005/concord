# Fields the UI needs and the contracts lack

Contracts are frozen at 1.0.0 (T-24). Closed items are struck through; declined items are final (backend decision 0040, not in the PRD) and the UI adapts.

| Screen | Gap | Status |
| --- | --- | --- |
| U-10 Impact | `MetricsSummary` | ~~Closed~~: built on `MetricsSummary` (T-23) |
| U-11 Evals | `EvalRun` | ~~Closed~~: built on `EvalRun`, `EvalRunsPage`, `EVAL_METRICS` |
| All | `InvoiceDetail`, `MatchStatus`, `ScoreParts` exports | ~~Closed by T-22~~ |
| Queue | Auto-approval vs human approval | ~~Closed~~: `InvoiceListItem.autoApproved`; the pill reads "Approved by rules" or "Approved by a person" |
| Queue | `sort` values | ~~Closed by T-22~~ |
| Queue | Per-document match dots (INV / PO / RCV) | Declined. No dots in the list. |
| Review, Issues | Approval-tier read endpoint (G15) | Declined. Role gating uses `requiredRole` only. |
| Issues | Paid dates and the original's bank, GRN, line count in the duplicate diff | Declined. The diff shows vendor, number, date, total. |
| Review | Per-check results | Declined. The Checks list shows only the exceptions that fired; it never claims a rule passed. |
