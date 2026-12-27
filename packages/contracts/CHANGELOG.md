# @concord/contracts

Zod schemas shared by the API and the UI. Frozen at 1.0.0 by T-24: a shape change needs a version bump here, a line below, and new pins in `apps/api/test/contracts-freeze.test.ts`. `apps/api/openapi.json` is generated from these schemas (`pnpm openapi`); CI fails if it drifts.

## 1.0.0 (2026-12-27)

First frozen release: batches, extraction, invoices (list, detail, decisions, field fixes), events v1, metrics, eval runs, Ask, limits, policy, masters, and the response and problem bodies in `responses.ts`.
