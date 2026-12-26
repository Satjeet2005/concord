# Fields the UI needs and the contracts lack

Nothing here is built. Each item needs the backend (or an owner decision) first.

| Screen | Missing | Effect |
| --- | --- | --- |
| U-10 Impact | `MetricsSummary` has no field-level definition in the PRD or contracts | Screen not built; no data layer |
| U-11 Evals | `EvalRun` has no field-level definition | Screen not built; no data layer |
| All | `InvoiceDetail` (and `MatchStatus`, `ScoreParts`) are PRD text, not exported by `@concord/contracts` | Mirrored in `app/lib/types.ts`; swap at T-24 |
| Queue | No way to tell auto-approval from a human approval | Tab says "Approved" |
| Queue | Per-document match result on the list item | No INV / PO / RCV dots |
| Queue | `sort` values for `GET /v1/batches/:id/invoices` are undefined | Sorting is client-side |
| Review, Issues | Policy approval tiers have no read endpoint (G15) | Role gating uses `requiredRole` only |
| Issues | Paid dates and the original's bank, GRN and line count | Duplicate diff shows vendor, number, date, total |
| Review | Per-check results | Checks are derived from open exceptions |
