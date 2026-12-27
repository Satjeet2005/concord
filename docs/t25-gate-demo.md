# T-25 demonstration: a broken rule is blocked

PR #1 (closed, not merged) set `priceTolerancePct` to 50 in `apps/api/config/policy/ap_policy.json`. CI ran on 2026-12-27; the `eval gate (re-scored dev run)` job failed and commented this on the PR (I cannot take a screenshot; this is the comment text, and the run is https://github.com/Satjeet2005/concord/actions/runs/52071324761):


### Eval gate: blocked

Synthetic data, dev split, 160 invoices, re-scored from the committed raw model output (no model call). A drop of more than 2 points, any rise in false approvals, or a failed gate blocks.

| Metric | Now | main | Change | Gate |
| --- | --- | --- | --- | --- |
| field_accuracy | 0.998 | 0.998 | 0.0 pts | pass |
| grounded_rate | 0.998 | 0.998 | 0.0 pts |  |
| route_accuracy | 0.938 | 0.994 | -5.6 pts **REGRESSION** |  |
| exception_recall | 0.933 | 1.000 | -6.7 pts **REGRESSION** | FAIL |
| exception_precision | 1.000 | 1.000 | 0.0 pts | pass |
| min_recall_by_code | 0.000 | 1.000 | -100.0 pts **REGRESSION** | FAIL |
| min_precision_by_code | 1.000 | 1.000 | 0.0 pts |  |
| false_approvals | 3 | 0 | +3 | FAIL |
| ready_ungrounded_fields | 0 | 0 | +0 | pass |

- route_accuracy fell 5.6 points
- exception_recall fell 6.7 points
- min_recall_by_code fell 100.0 points
- false approvals rose from 0 to 3
- PRD gate failed: false_approvals
- PRD gate failed: exception_recall
- PRD gate failed: min_recall_by_code

Codes below 100%: PRICE_VARIANCE


The TypeScript and Python checks failed on the same PR (the policy fixture and rule tests), so the change was caught three ways. The eval gate alone also catches it: locally it reported 3 false approvals and PRICE_VARIANCE recall 0%.
