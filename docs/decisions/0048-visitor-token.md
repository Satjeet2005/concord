# 0048. Visitor token bound to one sample batch

Date: 2026-12-29. Status: decided (user, 2026-12-29).

## Context

`POST /v1/batches/sample` was public, but every read route and the agent WebSocket needed a bearer
token (decisions 0005, 0031). An anonymous visitor could start a sample batch and then not read it or
watch it: the public demo's Live page got 401 on the socket. Confirmed on staging before the fix.

## Options

1. Public read of sample batches (no token). Small, but anyone with an id could read and decide.
2. A token returned by the sample call, bound to that batch. Chosen.
3. A shared demo token in the web bundle. Rejected: public, and a clerk token can decide.

## Decision

- `POST /v1/batches/sample` returns `visitorToken`: 24 random bytes (`vis_...`), only its SHA-256 in KV
  (`auth:token:{hash}` = `{userId:'visitor', role:'clerk', batchId}`), TTL 24 h, the same as the cleanup
  cron. Contracts 1.3.0 (with `InvoiceListItem.supplierName`).
- It works for: `GET /v1/batches/:id`, `.../invoices`, `GET /v1/invoices/:id`, `GET /v1/documents/:id/pdf`
  (the Live page shows the PDF), `POST /v1/invoices/:id/decision`, the `/agents/batch-agent/:id`
  WebSocket, and `POST /v1/ask`. All of them only for its own batch; another batch or an upload batch is 404
  (WebSocket: 401). Every other route (create/upload/start, metrics, evals, GRNs, masters, field fixes,
  reprocess, the agent's HTTP routes) is 403 `FORBIDDEN_ROLE` or 401. Field fixes and reprocess were not
  in the list, and reprocess spends model requests.
- The token is checked against the batch row on every call: if the batch is not `source = 'sample'`, or is
  gone, the token is 401.
- **Roles.** A visitor sends `X-Concord-Role: clerk | manager | cfo` (default clerk) and acts as that
  role; the decision's actor is `visitor-{role}`. Only visitor tokens read the header; a normal token
  ignores it. Core's `decide()` still applies, so a clerk is still refused a manager's approval.
- **Ask.** A visitor's question is forced to its own batch and counts against `visitor.askPerDay`
  (default 10, UTC day, all visitors, D1 counter `ask:visitor:day`). Past it: 429 `RATE_LIMITED`, scope
  `visitor-daily`, "Ask's daily demo limit is reached." The counter is separate from the eval budget, and
  a refused question makes no model request.
- **Rate limit.** `visitor.perTokenPerMinute` (default 120) per token per UTC minute (D1 counter
  `visitor:{token hash prefix}`). The sample caps (per IP, per day) are unchanged.

## Costs and limits

- One KV write per sample batch (cap 40 a day; the free plan allows 1,000).
- One D1 counter write per visitor request (about 120 an hour for a busy visitor against 100,000 a day).
- A visitor request also reads one `batches` row to check the source.
- The token is in the response body, so the UI keeps it in sessionStorage per batch. It is not a login:
  anyone holding it can act as any demo role on that one synthetic batch for 24 h.

## Tests

`apps/api/test/visitor.test.ts` (16): token stored hashed; reads own batch; 404 on another sample batch
and an upload batch (batch, list, invoice, PDF, decision); 403 on unlisted routes; 401 with no token, a
made-up token, after 24 h, or when the batch is no longer a sample; role by header, clerk refused, bad
role 400, header ignored for a normal token; socket rule; per-token limit; the Ask cap and Ask scoped
to own batch. Seven mutants of the rules were killed.
