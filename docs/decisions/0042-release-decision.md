# 0042: the `release` decision

Date: 2026-12-27

## Context
A person's hold (`hold`, `request_credit_note`) could only be ended by a reject, so a hold placed by mistake or resolved off-system had no way back to review.

## Decision (the user's amendment)
- New action `release`, only from `on_hold` with hold reason `MANUAL` or `CREDIT_NOTE_REQUESTED`. `AWAITING_RECEIPT` stays system-managed (409).
- Roles: any role for `MANUAL`; manager or above for `CREDIT_NOTE_REQUESTED`. A reason is required. No tier or approval-limit check: a release is not an approval.
- Effect: the invoice is routed again on current data. `releasedStatus` (core) maps the route: `ready` and `exception` stay; `approved` (an auto-approval) becomes `ready` for the total's tier; `on_hold` (a receipt wait) becomes `exception`. So it never goes straight to `approved` and is never touchless (the metric also excludes invoices with a `release`). Nothing is stored as hold-expiry (it is derived from the invoice's receive date), so there is nothing to clear; the release is the latest decision, which is why the sweep and re-evaluation treat any later system hold as the system's again. `sweepHolds` now looks at the latest decision per invoice, not any past hold (a bug the release would have exposed).
- `invoice.status` is published from the REST decision as for the others, with the status after routing.
- `allowedDecisions({ invoice, exceptions, actor })` in `packages/core` lists the actions `decide()` would accept; a test checks it agrees with `decide()` for every status, hold reason, role and action.
- Contracts 1.1.0 (additive): `DecisionAction` + `release`; `DecisionResponse.status` + `ready`, `exception`. The event schema is unchanged. OpenAPI regenerated; the freeze test pins updated.

## Database
`decisions.action` has a CHECK constraint, so SQLite needs the table rebuilt: `migrations/0003_decisions_release.sql` (create `__new_decisions` with the wider CHECK, copy, drop, rename). It copies every row, but it drops and renames a table, so it is not an additive migration: staging needs the user's OK on this exact SQL. Until it is applied on staging, a `release` there returns 500 on the insert; every other decision works.

## Tests
Core: every hold reason x every role (9), reason required, impossible from other statuses, a hold reason on a non-held invoice, release-then-approve role, `releasedStatus` (4), `allowedDecisions` (7); mutation check 5 of 5 killed. API: release by any role with audit row and event, reason and receipt-hold refusals, credit-note hold needs a manager, release then approve needs the tier's role, never touchless, a later system hold is swept.
