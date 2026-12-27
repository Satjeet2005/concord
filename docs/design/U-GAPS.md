# Fields the UI needs and the contracts lack

Nothing here is built. Each item needs the backend (or an owner decision) first.

| Screen | Missing | Effect |
| --- | --- | --- |
| U-10 Impact | `MetricsSummary` has no field-level definition in the PRD or contracts | Screen not built; no data layer |
| U-11 Evals | `EvalRun` has no field-level definition | Screen not built; no data layer |
| All | ~~`InvoiceDetail`, `MatchStatus`, `ScoreParts` not exported~~ | Closed by T-22: imported from `@concord/contracts` |
| Queue | No way to tell auto-approval from a human approval | Tab says "Approved" |
| Queue | Per-document match result on the list item | No INV / PO / RCV dots |
| Queue | ~~`sort` values undefined~~ | Defined by T-22 (`amountAtRisk`, `updatedAt`, `total`, `invoiceDate`, each with `-`); the queue still sorts client-side until T-24 |
| Review, Issues | Policy approval tiers have no read endpoint (G15) | Role gating uses `requiredRole` only |
| Issues | Paid dates and the original's bank, GRN and line count | Duplicate diff shows vendor, number, date, total |
| Review | Per-check results | Checks are derived from open exceptions |
| Decisions | Decision notes say hold is open to every role; `decide()` in core applies `requiredRole` and the approval limit to hold and reject too (decision 0037, line 19) | UI follows core: Hold, Reject and credit-note are disabled below the required role. Confirm which is intended |
