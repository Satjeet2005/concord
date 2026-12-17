# 0006. Throttling, daily quota and eval request budget

Date: 2026-12-17 · Status: accepted

## Decision

- Limits are stored in `config:models` (seed file `apps/api/config/models.default.json`), never in code.
- Throttle to 80% of each limit: Flash-Lite 12 RPM, Flash 4 RPM.
- Daily usage per model is counted in KV, key `usage:{model}:{pacificDate}`, with the date in `America/Los_Angeles`,
  because RPD resets at midnight Pacific.
- Before a call would exceed a model's daily quota, `llm/call.ts` moves down the fallback chain instead of waiting for a 429.
- On a 429: exponential backoff with jitter, honour `retry-after`, then fail over to the next model in the chain.
  Every call logs which provider served it.
- Eval runner: `--rpm` (default 12), `--max-requests` (default 250, which is 50% of Flash-Lite's RPD) and `--slice N`.
  It prints the estimated call count before each run and asks you to confirm when it is above `--max-requests`.
- Planning figure: about 170 calls per full test-split run. Do not run the full dev and full test splits on the same day;
  use `--slice` for day-to-day work.
- The runner refuses `--split test` without `--ci` (PRD).

## Consequences

- The default flags are already in `evals/src/evals/cli.py` and tested; the throttle and confirmation prompt arrive with T-09.
- Daily counters in KV compete for the 1,000 writes/day (flag F3). Moving them to D1 needs your approval.
