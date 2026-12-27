# 0041: T-25 eval gate

Date: 2026-12-27

## Context
T-25: block a PR whose eval drops more than 2 points against `main`, and comment the summary on the PR.

## Decision (revised 2026-12-27 on the user's answers)
1. **The PR gate is free and real.** `evals/baseline/dev-raw.json` is the raw model output of the full `extract.invoice@v4` dev run (160 invoices; the 159 of the first run plus the one retried). On every PR, `scripts/eval-gate.ts` re-scores it with the PR's code (`eval-extract --rescore`: grounding, repair, validation), runs the extracted values through the rules and routing (`downstream-check`), and compares with `evals/baseline/dev.json` (built from the same run). It blocks on a metric worse by more than 2 points, any rise in false approvals, or a failed PRD gate (false approvals 0, exception recall, per-code recall, precision, field accuracy, no ungrounded field on a ready invoice). No key, zero provider requests. `line_match_f1` needs the pipeline, so only the real run scores it. The comment is posted with the stock `gh` CLI. The job generates the dev split with `uv run datagen --seed 42`.
2. **The real-model gate stays manual:** a `workflow_dispatch` job for prompt or model changes, not wired with secrets now. It uses `uv run evals --comment-file`; `evals/src/evals/compare.py` (`--baseline`) compares a real run with an earlier report.
3. **Baseline:** built from that run. No new model run.
4. **Demonstration** (Done-when): a PR that breaks one rule is blocked by CI; the screenshot is kept for the README; the PR is closed.
