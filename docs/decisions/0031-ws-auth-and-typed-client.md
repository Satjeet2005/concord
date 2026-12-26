# 0031: WebSocket auth by subprotocol, chained routes for the typed client

Date: 2026-12-26

## Context
The UI session asked for (1) lint-clean `main`, (2) `hc` types that see every route, (3) a browser-safe auth for the BatchAgent WebSocket. Decision 0029 had put the token in `?token=`.

## Decision
- **WebSocket auth** (API contract): `new WebSocket('wss://<host>/agents/batch-agent/<batchId>', ['concord.v1', 'bearer.<token>'])`. The token travels in `Sec-WebSocket-Protocol`, never in the URL, so no URL log records it. The server checks the `bearer.` entry and echoes only `concord.v1`. Non-browser clients may send `Authorization: Bearer`. No valid token: 401 before the upgrade. `?token=` is removed. No ticket endpoint is needed (the PRD has none).
  Demo tokens must use characters valid in a subprotocol (letters, digits, `-`, `_`, `.`).
- **Frames** on the socket: (a) Agents SDK frames (`cf_agent_state` carries `BatchState`; the SDK also sends identity and MCP frames the UI can ignore); (b) text frames that are `ConcordEvent` JSON with `v: 1` (step, invoice.status, agent.delta, agent.tool, batch.done). The UI tells them apart by the `v` and `type` fields; unknown frames are ignored.
- **Typed client**: route registrations are chained in `app.ts` and in each route file, `AppType` is exported from `apps/api/src/app.ts`, and `test/client-types.test.ts` fails `tsc` if a route stops resolving.
- **Lint**: `pnpm check` passes on `main`; the two files named in the report had no remaining error on `main` (5 unused-import warnings in tests were fixed).
- T-27: the API Worker will serve the web build as static assets on the same origin (no CORS). Noted, not started.

## Not verified
The subprotocol echo is wrapped around the SDK's 101 response and is not covered by a test (the Workers pool is not used here). Check it with a browser once the UI connects.
