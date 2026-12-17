# 0005. Auth: bearer demo tokens in KV

Date: 2026-12-17 · Status: accepted

## Decision

`Authorization: Bearer <token>`. KV maps `auth:token:{sha256}` to a seeded user (clerk, manager, CFO). `POST /v1/eval-runs`
needs the `CI_TOKEN` secret. No sign-in UI in this phase.

## Consequences

- Auth lookups are KV reads (100,000/day on Free); seeding the tokens is a few KV writes against the 1,000/day limit.
