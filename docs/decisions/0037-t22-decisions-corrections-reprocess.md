# 0037. T-22: decisions, corrections, reprocess, GRNs and review reads

Date: 2026-12-27. Builds on the user's answers (a) to (d) of 2026-12-26 and decisions 0021 and 0035.

## Decisions
- **Rules in core.** `decide()` in `packages/core/src/decide.ts` holds the transitions, reasons, role and limit checks and the waiver rule; the route loads rows, calls it and writes the result. Tests first, 32 cases, 5 of 5 mutants killed. Order of checks: stale `expectedStatus` and impossible transitions (409), then missing reason (400), then role and limit (403).
- **Manual holds are the person's.** A `hold` or `request_credit_note` decision puts the invoice on `on_hold`; the sweep and `matchGroup` skip such invoices (latest decision decides), and `holdReason` is derived from that decision. No column was added (the migration rule allows additive creates only). Proposed, not asked: a plain `hold` is exempt from the sweep like a credit-note hold; the user only named the credit-note hold.
- **Corrections.** `corrections` row plus a `field_extractions` row with `prompt_version = 'manual'`, id deterministic per (invoice, line, field), so a second fix replaces the first manual row. `effectiveFields()` reads the invoice's current prompt version plus manual rows, manual winning; older versions stay stored but unread. `applyFieldToRow` writes the typed value onto `invoices` / `invoice_lines` using the extraction normaliser (`normaliseField` in core). `planMatch` reads the PO number through the same view, so a corrected PO number moves the invoice.
- **Stale explanations.** When a re-evaluation changes an exception's `facts`, its stored explanation, suggested action and citations are cleared; the detail route then shows the deterministic template, so a read never calls a model. An expired receipt hold stores `holdExpiredOn` in the NO_RECEIPT facts and the template says the hold ended on that date.
- **To-date quantities.** `evaluateInvoice` now returns `toDate` (billed before, accepted so far) per matched line; `matchGroup` stores them in the existing `line_matches.billed_to_date_milli` and `received_to_date_milli` columns (the second holds the accepted quantity).
- **Reprocess.** Instance `reprocess-<docId>-<version>` on the batch's BatchAgent (`reprocess()`), stage `reprocess` in `ReconcileWorkflow`. It extracts under the new version, re-applies corrections, clears an earlier failure, then evaluates the group. A refused request (budget, quota) returns `PROVIDER_QUOTA` and leaves the invoice untouched. No explanation is regenerated, so a replay costs the extraction requests only.
- **Reads.** `GET /v1/batches/:id/invoices` (keyset cursor over `(sort value, id)`, any of four sorts), `GET /v1/invoices/:id` (`InvoiceDetail`), `GET /v1/documents/:id/pdf`, `POST /v1/grns`. Any signed-in role may read, fix a field, reprocess or add a GRN; decisions follow `decide()`.

## Contract changes (before the T-24 freeze)
`CitedValue.correctedBy`; `InvoiceDetail` gains `filename`, `totalPaise`, `promptVersion`, `holdReason`, `holdExpiresOn`, `failure`; new `DecisionBody`, `FieldFixBody`, `ReprocessBody`, `CreateGrnBody`, `InvoiceListQuery`, `InvoiceListPage`, `ExceptionCode`.

## Update (2026-12-27)
`hold` is allowed for every role regardless of required role or limit; the role and limit check stays for approve, reject, waive and request_credit_note.

## Open
- Who may reprocess or add a GRN: any role for now (the batch budget bounds the cost).
