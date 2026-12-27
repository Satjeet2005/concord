# 0040: Config by script, and invoice.status from REST routes

Date: 2026-12-27

## Context
T-24 found two gaps. The PRD listed `PUT /v1/config/policy` and `/v1/config/models`, which were never built. And decisions, field fixes and new receipts changed an invoice without telling other open screens (`reviewDeps.report` was a no-op).

## Decisions
1. **Config by script, limits and models only.** `scripts/push-config.ts` validates `config:limits` and `config:models` with their zod schemas (nothing is written if any fails) and writes KV through wrangler (`--target local|staging`, `--only`, `--dry-run`). No config routes: a write path to quota and model settings has no UI need. The PRD API table row is removed. **Policy and prices stay bundled** with the Worker: a change goes through a PR and a deploy, so it is tested, pinned and auditable (amended 2026-12-27 on the user's instruction; the first version of the script also pushed them, and the Worker never read those keys).
2. **Events from REST.** `reviewDeps.report` now finds the invoice's batch and hands the event to `BatchAgent.publish`, which broadcasts it and rebuilds the counts from D1. A decision publishes its own `invoice.status`; field fixes, new receipts and waiver or rejection re-evaluations already produced events in `matchGroup` and `sweepHolds` and now reach the screens; reprocess already reported through its Workflow instance. A failed publish is logged and never fails the request. The `invoice.status` schema is unchanged, so there is no version bump (the freeze test still passes).
3. **UI gaps declined:** per-document match dots, an approval-tier GET, duplicate-diff extras and per-check results are not in the PRD and are not built.
4. **Tag** `contracts-v1.0.0` after this merges.
