# 0045: AWAITING_DOCUMENT hold

Date: 2026-12-28. Status: decided (PRD amendment approved by the user).

## Context
T-26 v1: invoice 2 of c_0073 was a planted duplicate whose original failed with `PROVIDER_QUOTA`. With the original missing, the duplicate check could not fire and the invoice was auto-approved (a false approval).

## Options
1. Leave as is: the failed document is visible only as a failure. Risk: false approvals.
2. Hold every invoice in a batch that has any failed document. Too broad.
3. Hold invoices of the same vendor as a failed document (chosen).

## Decision
- New system hold reason `AWAITING_DOCUMENT`; core `route()` returns `on_hold` with `awaitingDocument: true` when the flag is set and no exception is open.
- Vendor attribution: `supplierGstin`, else master-vendor GSTIN found in the parsed text. Unattributable failed documents hold nothing.
- No expiry; the sweep skips it. Clears when the failed document is reprocessed and the group is evaluated again.
- Release: manager or above, reason required; the invoice then stays `ready`, never touchless.
- Contracts 1.2.0 (additive enum value), OpenAPI regenerated.

## Consequences
A document that fails and cannot be attributed to a vendor still allows a false approval; reprocessing is the remedy. Shown in the UI as an on_hold reason.
