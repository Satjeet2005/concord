# 0011. Gemini reference prices, with effective dates

Date: 2026-12-17 · Status: accepted

## Context

Free tiers bill nothing, but reports should show what a run would cost on a paid plan. Google announced that
`gemini-3.8-flash` doubles in price on 2027-01-01, so one fixed price per model would be wrong within two weeks.

## Decision

- `config:prices` (seed `apps/api/config/prices.default.json`) is in USD, stored as micro-USD per 1M tokens
  (`$0.30` is `300000`). `usdToInr` stays `null` until we set a rate.
- `paidEquivalent` is a list of entries with inclusive `validFrom` and `validTo` dates (`null` is open-ended).
  `priceOn(entries, date)` picks the entry by each call's date. The schema rejects overlapping windows,
  inverted windows, and two open-ended windows.
- Standard tier only. No batch, flex or context-caching prices.
- `billed` stays 0 for every model while we are on free tiers.

| Model | From | To | Input $/1M | Output $/1M |
| ----- | ---- | -- | ---------- | ----------- |
| `gemini-3.5-flash-lite` | open | open | 0.30 | 2.50 |
| `gemini-3.8-flash` | open | 2026-12-31 | 0.75 | 3.75 |
| `gemini-3.8-flash` | 2027-01-01 | open | 1.50 | 7.50 |

- Source: https://aistudio.google.com/docs/pricing, read on 2026-12-17. The page prints no last-updated date,
  so `source.readOn` is the date we read it. Re-read it before trusting these for anything that matters.
- Workers AI `gpt-oss-20b` has no reference price yet (`null`).

## Consequences

- `llm/call.ts` (T-08 onward) looks up the price by the call date and logs micro-USD cost next to tokens.
- The 2027-01-01 change needs no deploy: both windows are already in the config.
