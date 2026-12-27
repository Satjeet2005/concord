# 0041: T-25 eval gate

Date: 2026-12-27

## Context
T-25: block a PR whose eval drops more than 2 points against `main`, and comment the summary on the PR.

## Decision
- `evals/src/evals/compare.py` and `uv run evals --baseline FILE --comment-file FILE`: regression means a metric worse by more than 0.02 (false-approval rate worse when it rises); a missing metric is never a regression; any failed PRD gate also fails the run. Tested, including a stub run that is blocked against a baseline.
- Baseline: a committed report, `evals/baseline/<split>.json`, refreshed from a main run. The PRD said "latest run on main"; the API does not store a branch, and a file in the repo is auditable and needs no token.
- `.github/workflows/eval.yml` runs the slice and comments with the stock `gh` CLI (`--edit-last`, one comment per PR). No third-party action.

## Open (needs the user)
The workflow is switched off (it needs the variable `CONCORD_EVAL_URL` and the secret `CONCORD_CI_TOKEN`) because:
1. A PR's code is not what staging runs. A real gate needs the PR's Worker served somewhere: `wrangler dev` inside CI needs the Gemini key and AI Gateway secrets in GitHub.
2. Each case costs about 3 provider requests against the 500-a-day free quota, so a 30-case slice per PR commit is about 90 requests.
3. The first baseline needs one real run (at most 30 cases) committed by a person.
The "deliberately broken PR" Done-when needs 1 to 3 and a GitHub PR, so it is not done.
