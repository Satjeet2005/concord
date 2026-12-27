# 0040: Config by script, and invoice.status from REST routes

Date: 2026-12-27

## Context
T-24 found two gaps. The PRD listed `PUT /v1/config/policy` and `/v1/config/models`, which were never built. And decisions, field fixes and new receipts changed an invoice without telling other open screens (`reviewDeps.report` was a no-op).

## Decisions
1. **Config by script.** Policy, models, limits and prices are managed by `scripts/push-config.ts`: it validates each file with its zod schema (nothing is written if any fails) and writes KV through wrangler (`--target local|staging`, `--only`, `--dry-run`). No config routes: an unauthenticated-by-role write path to the quota and model settings is a risk with no UI need. The PRD API table row is removed. The Worker reads `config:limits` and `config:models` from KV today; `config:policy` and `config:prices` are written but the Worker still uses the bundled files, so those two change with a deploy until a ticket makes it read them.
2. **Events from REST.** `reviewDeps.report` now finds the invoice's batch and hands the event to `BatchAgent.publish`, which broadcasts it and rebuilds the counts from D1. A decision publishes its own `invoice.status`; field fixes, new receipts and waiver or rejection re-evaluations already produced events in `matchGroup` and `sweepHolds` and now reach the screens; reprocess already reported through its Workflow instance. A failed publish is logged and never fails the request. The `invoice.status` schema is unchanged, so there is no version bump (the freeze test still passes).
3. **UI gaps declined:** per-document match dots, an approval-tier GET, duplicate-diff extras and per-check results are not in the PRD and are not built.
4. **Tag** `contracts-v1.0.0` after this merges.
