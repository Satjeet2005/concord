# 0002. Cloudflare AI Gateway on the free plan, with caching

Date: 2026-12-17 · Status: accepted

## Context

Eval reruns of unchanged prompts should not spend Gemini quota (500 RPD for Flash-Lite, 20 for Flash).

## Options

1. Cloudflare AI Gateway, free plan. Native to Workers, caching, per-request logs. **Chosen.**
2. No gateway: simpler, but every rerun costs quota.
3. A third-party gateway: another account and key.

## Decision

AI Gateway (free plan) with caching **on**. Calls are tagged with batch id, invoice id and purpose.
`llm/call.ts` still writes its own `llm_calls` row, so cost and token reporting does not depend on gateway logs.

## Consequences

- Cached calls distort latency, so latency is reported from uncached calls only (PRD).
- Free plan keeps 100,000 stored logs per account (older gateways). Gateways created after 2026-09-24 use Workers Logs
  limits, which are flagged as unchecked (F11 in `docs/setup-cloudflare.md`).

## Applied settings (2026-12-17, gateway `concord-staging`)

- Logging on (100k logs, delete oldest), caching on (default TTL), authenticated gateway on.
- Rate limiting, spend limits and gateway retries are **off**: `llm/call.ts` owns throttling and retries (decision 0006).
- The Gemini key is a Worker secret (not BYOK in the gateway). Workers AI billing is set to Standard.

## Workers AI billing (confirmed by the user, 2026-12-17)

Workers AI billing is Standard, but on the Workers Free plan usage hard-stops at 10,000 Neurons a day and there is no
card on the account, so exceeding the allowance fails the call; it cannot bill. A failed Workers AI call is handled by
`llm/call.ts` like any other provider failure.

