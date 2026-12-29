# T-26b: fresh test-split run (2026-12-29)

Staging, `evals --split test --ci --data-dir datagen/out/seed-20261229`, 109 invoices in 80 cases (seed 20261229, `--number-offset 1000`, 40 new vendors), code frozen at `7c5eb43`, prompts `extract.invoice@v4`, `agent.exception@v4`. Nothing was fixed or tuned during the run. The official result is `docs/evals/t26b/20261229T083549Z_7c5eb43.{json,md}` (unchanged).

**Result: one gate failed.** `min_recall_by_code` 0.833 (`GST_RATE_INVALID` 5 of 6). False approvals 0, exception recall 0.988, precision 0.988, route accuracy 0.991, field accuracy 0.999, grounded rate 1.000, line-match F1 1.000.

| Miss | Cause |
| --- | --- |
| c_0023/1 `GST_RATE_INVALID` not raised | A no-PO tally invoice; a coincidental slab mix was 24 paise from the printed tax, inside the ₹1 tolerance. A real rule weakness (decision 0026 amendment, T-35), not a generator gap and not the slab table. |
| c_0072/2 spurious `FIELD_UNVERIFIED` on `grandTotal` | The model cited span 73 for "347113.32"; the page prints "Total due \| INR 347113.32". Grounding failed on the cited span (the failure reason was not stored; probably a label-span citation, as c_0008 in T-26). Safe direction (review). |

**Requests.** 210 provider requests (cap 350, estimate 327): classify 21 rows / 22 attempts, extract 117 / 133, agent 52 / 52 (one step each). 0 invoice failures, 0 template explanations (81 of 81 from the agent), all 11 batches done in about 23 minutes.

**Rows written (08:00 UTC hour).** D1 13.1k written and 1.31M read, Durable Objects 1.5k written. Staging totals for the UTC day were 45.6k D1 and 4.4k DO rows at the end of the run.

**Post-fix re-score (not held-out).** After T-35 the stored output was re-scored with no request: `docs/evals/t26b/postfix-rescore_*.{json,md}`. Only c_0023 changes (`GST_RATE_INVALID` now raised); min recall by code 1.000, exception recall 1.000, precision still 0.988 (the c_0072/2 false exception remains). This is labelled "post-fix re-score, NOT held-out": the rule was changed after the split was read. A clean held-out measurement needs another fresh split.
