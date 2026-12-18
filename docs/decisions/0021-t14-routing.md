# 0021: T-14 routing

Date: 2026-12-18

## Decisions

- **`route(inv, exceptions, policy, asOf)` is pure.** `asOf` is a Pacific calendar date passed in by the caller (`pacificDate(now)` in the Worker); a test sets the system clock to 1999 and 2099 and gets the same route. `addDays` and the day comparison are calendar arithmetic on ISO strings.
- **The hold counts from the date the invoice was received** (`pacificDate(invoices.created_at)`, passed as `receivedOn`), so a re-route never restarts it. `holdExpiresOn = receivedOn + receiptHoldDays`. On that day the invoice is still `on_hold`; the day after it is an `exception` (required role = the amount tier, since `NO_RECEIPT` is a review) with `holdExpired` and `holdExpiredOn` set, so the explanation can say why.
- **Waived and resolved exceptions** do not raise the required role, do not count toward the hold, and add nothing to the amount at risk. They still keep the invoice out of `ready` and `approved`, so a waiver never makes an invoice touchless and the false-approval gate cannot be reached through a waiver. (A property test covers it.)
- **Tier limits are inclusive:** exactly ₹1,00,000 is a clerk's, one paisa more is a manager's.
- **`Role` and `ROLE_ORDER`** are declared in core (no dependency on contracts); `apps/api/test/route-policy.test.ts` checks they equal the contracts' and that the parsed `PolicyConfig` is accepted by `route()` as is.
- **Re-runs (user instruction, 2026-12-18):** rejecting an invoice, and approving a waiver that changes the quantities that count, re-run every later still-open invoice on the same PO, like a correction. Written into the PRD "Ordering and re-runs" paragraph and into T-22's Done-when. The core test: a duplicate counts toward billed-to-date and blocks a later genuine invoice with `QTY_OVER_RECEIVED`; marking the duplicate rejected clears it.
- **Dataset check:** all 160 dev invoices route to their labelled status (ready, exception, on_hold).

## Decided (2026-12-18): what takes an invoice out of `on_hold` when the hold expires

Options 1 and 2, no Cron Trigger (no new Cloudflare product).

- **Sweep** (T-18): at the start of a batch and at GRN import, one indexed query re-routes every `on_hold` invoice past `holdExpiresOn`.
- **Re-route on read** (T-22): reading an `on_hold` invoice, or listing `status=on_hold`, first re-routes those past `holdExpiresOn`.
- **Both are idempotent:** running twice changes nothing.
- **No model call:** an invoice whose hold expired gets its explanation from the deterministic `NO_RECEIPT` template with `holdExpiredOn`. Reads never spend Gemini quota.
- **Tests:** both paths, plus one that a `GET` on an expired invoice creates zero `llm_calls` rows.
- **Waivers confirmed:** any exception, waived or not, keeps an invoice out of `ready` and `approved`; a waiver only lowers the required role.
