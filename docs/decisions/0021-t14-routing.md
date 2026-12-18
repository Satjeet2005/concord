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

## Open: what takes an invoice out of `on_hold` when the hold expires

`route()` now answers correctly if someone calls it with a later `asOf`. Nothing calls it. The PRD says a new GRN re-matches `on_hold` invoices, but not what happens when no GRN arrives. Nothing is built; the options, smallest first:

1. **Re-route on read.** When an `on_hold` invoice or the `status=on_hold` list is read, first re-route any whose `holdExpiresOn` is before today (Pacific). No new infrastructure and no schedule; the cost is a write on a read path, and an expired invoice stays `on_hold` in storage until someone looks.
2. **Sweep on the next batch start and the next GRN import.** Both already touch `on_hold` invoices. One indexed query selects the expired ones and re-routes them. Nothing runs between events, so a quiet system leaves expired holds in place.
3. **A Cron Trigger once a day.** The only option that works with no traffic. It is a Cloudflare feature not yet in use here, so it needs your approval; the free plan allows it.

Recommendation: 1 plus 2. 2 keeps stored status honest whenever the system is active, and 1 covers the quiet case at the moment a person looks, with no new product. Decide before T-18.
