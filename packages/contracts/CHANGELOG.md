# @concord/contracts

Zod schemas shared by the API and the UI. Frozen at 1.0.0 by T-24: a shape change needs a version bump here, a line below, and new pins in `apps/api/test/contracts-freeze.test.ts`. `apps/api/openapi.json` is generated from these schemas (`pnpm openapi`); CI fails if it drifts.

## 1.5.0 (2027-01-02)

Additive. `LimitsConfig.sample.internalBatchesPerDay` (default 10): sample batches per UTC day for a caller that sends the CI token on `POST /v1/batches/sample`, counted apart from the public `batchesPerDay` so the deploy E2E and measurements never use a public slot (decision 0052). Public and internal together may not exceed the 60% write budget (42 a day); `scripts/push-config.ts` refuses a pair over it. No route's request or response shape changed.

## 1.4.0 (2026-12-30)

Additive. `EvalRunListItem` (and so `EvalRun`) gains `kind` (`dev-baseline`, `held-out`, `held-out-retired`, `post-fix-rescore`, `ci-pr`), `heldOut`, `label` and `note` (string or null), so a page can say how far to trust a run (decision 0049). `GET /v1/eval-runs` and `GET /v1/eval-runs/{id}` need no token (per-IP limit); the list leaves out `ci-pr` runs and puts the held-out run first. `GET /v1/metrics/summary` accepts a visitor token and answers for that token's own batch only. Nothing was removed or renamed; a client that builds an `EvalRunListItem` itself needs the four new fields.

## 1.3.0 (2026-12-29)

Additive. `InvoiceListItem.supplierName` (string or null): the seller name as extracted from the invoice, beside the master `vendorName`; a person's field fix wins. `SampleResponse.visitorToken`: `POST /v1/batches/sample` returns a bearer token bound to that sample batch for 24 h (decision 0048). `LimitsConfig.visitor` (`perTokenPerMinute`, `askPerDay`, with defaults). A visitor token reads its own batch, invoices, PDFs and WebSocket, decides on its invoices as the role named in the `X-Concord-Role` request header, and may use Ask under a shared daily cap. Nothing was removed or renamed; a client that ignores the new fields is unaffected, but one that builds an `InvoiceListItem` or a `SampleResponse` itself needs them.

## 1.2.0 (2026-12-28)

Additive. `HoldReason` gains `AWAITING_DOCUMENT`: the system holds an invoice that would be `ready` or `approved` while a document of the same vendor in the same batch has failed and is unresolved (decision 0045). It clears when routing runs again without that failure; a manager or above may `release` it with a reason (`allowedDecisions` lists it). The event schema is unchanged. Nothing was removed or renamed; a client that switches exhaustively over `holdReason` needs the new case.

## 1.1.0 (2026-12-27)

Additive. `DecisionAction` gains `release` (only from `on_hold` with hold reason `MANUAL` or `CREDIT_NOTE_REQUESTED`; decision 0042), so `DecisionBody.action` and `InvoiceDetail.decisions[].action` accept it. `DecisionResponse.status` gains `ready` and `exception`, the places a release can go. Nothing was removed or renamed; a 1.0.0 client that never sends `release` is unaffected, but one that switches exhaustively over the response status or the action will need the new cases.

## 1.0.0 (2026-12-27)

First frozen release: batches, extraction, invoices (list, detail, decisions, field fixes), events v1, metrics, eval runs, Ask, limits, policy, masters, and the response and problem bodies in `responses.ts`.
