# 0039: T-24 OpenAPI from the contracts, and the 1.0.0 freeze

Date: 2026-12-27

## Context
The PRD says routes are defined with `@hono/zod-openapi`. The routes already exist as chained plain Hono handlers whose `AppType` feeds the typed `hc` client (decision 0031), and they parse with the zod schemas in `packages/contracts`.

## Options
1. Rewrite every route as `createRoute` + `app.openapi`. Largest diff, risks T-15 to T-23 behaviour, and loses the chained `AppType` unless re-proved.
2. Keep the routes; register each route's contract schemas in an `OpenAPIHono` registry (`apps/api/src/openapi.ts`) and generate the document. Drift is caught by a test that compares the registered routes with the documented ones.
3. No spec. Rejected: T-24 requires one.

## Decision
Option 2 (deviation from the PRD wording, same outcome). `apps/api/openapi.json` is committed, served at `GET /v1/openapi.json`, regenerated with `pnpm openapi`; CI runs it and fails on a diff. `test/openapi.test.ts` fails if a route exists without documentation (or the reverse) or the file is stale. `packages/contracts` is 1.0.0; `apps/api/test/contracts-freeze.test.ts` pins a hash of every exported schema and of the event schema, so any change needs a version bump, a CHANGELOG line and new pins. Response bodies that had no schema (`Problem`, health, decision, reprocess, GRN, reindex) now live in `contracts/src/responses.ts`.

## Open
- The PRD lists `PUT /v1/config/policy` and `/v1/config/models`; neither is built. Not in the spec until decided.
- The git tag for contracts 1.0.0 needs the user's approval.
- REST decisions and corrections emit no `invoice.status` events; only the pipeline does.
