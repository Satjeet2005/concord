# 0004. Extra dependencies, CI actions and git remote

Date: 2026-12-17 · Status: accepted

## Decision

- TypeScript dev: `@cloudflare/workers-types`. No `@types/node`: tests import JSON and `?raw` files instead of using `node:fs`.
- Python dev: `ruff` (lint and format), `pytest`. No coverage plugin.
- AI client packages: `@ai-sdk/google`, `workers-ai-provider` (installed when first used, T-17).
- GitHub Actions: stock `actions/checkout`, `actions/setup-node`, `pnpm/action-setup`, `astral-sh/setup-uv`.
- pnpm build scripts allowed for `esbuild` and `workerd` only (wrangler's bundler and local runtime).
- Git: no remote yet. I write the workflow and run the same commands locally, so **CI is unverified until you push**.

## Consequences

- Ticket T-01's "passes in CI" cannot be confirmed until the repo is on GitHub.
