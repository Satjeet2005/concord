# Concord

[![ci](https://github.com/Satjeet2005/concord/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Satjeet2005/concord/actions/workflows/ci.yml?query=branch%3Amain)
[![eval](https://github.com/Satjeet2005/concord/actions/workflows/eval.yml/badge.svg?branch=main)](https://github.com/Satjeet2005/concord/actions/workflows/eval.yml?query=branch%3Amain)

**Three-way matching for Indian accounts payable.** Concord reads purchase orders, goods receipts and GST tax invoices, matches them line by line, and sends only the exceptions to a person. The model reads and explains; plain code checks the GSTIN, does the tax maths and makes every decision — with every value traced back to its place in the PDF.

**Live demo:** https://concord-api-staging.satjeet2005.workers.dev — click *Run the sample batch* (no sign-up, ~45 s, runs on recorded model responses so it costs nothing).

---

## Results

Measured on a **held-out test split** (fresh seed, never seen during development): 109 invoices across 80 cases and 5 PDF layouts.

| Metric | Held-out (T-26b) | Gate |
| --- | --- | --- |
| False approvals | **0** | must be 0 |
| Field accuracy | **99.9%** | ≥ 97% |
| Values grounded to a PDF span | **100%** | — |
| Exception recall / precision | **98.8% / 98.8%** | ≥ 95% / ≥ 85% |
| Lowest recall for any single exception code | 83.3% | ≥ 85% — **failed** (see below) |
| Route accuracy | 99.1% | report only |
| Line-match F1 | 1.000 | — |
| Agent explanations verified (no fallback) | 81 / 81 | fallback < 10% |

On the development split (160 invoices, the split used for tuning): 99.8% field accuracy, 0 false approvals, 100% recall on all 13 exception codes. Policy retrieval recall@3: 0.967 (30 questions).

Full reports: [`docs/evals/t26b-test-split.md`](docs/evals/t26b-test-split.md).

## How it was verified

Getting a model to produce plausible output is easy. Proving it is right is the work, so most of this project is the harness around the model.

- **Synthetic data with an independent oracle.** A Python generator produces 200 cases (POs, GRNs, invoices) across 5 realistic layouts, with 16 kinds of planted problems: wrong GST slab, quantity over received, duplicate invoices, invalid GSTIN check digits, tax maths errors, missing receipts. A separate oracle (`datagen/tests/oracle.py`) recomputes the expected exceptions from the data alone, and its result must match the generator's labels.
- **A CI gate that blocks bad changes.** Every pull request re-scores the stored model output and runs the downstream rules. A PR that causes even one false approval is blocked. To prove the gate works, [PR #1](https://github.com/Satjeet2005/concord/pull/1) deliberately loosened the price tolerance to 50% — the gate blocked it with 3 false approvals and 0% price-variance recall.

  ![Eval gate blocking PR #1](docs/images/t25-gate-blocked.png)

- **Held-out discipline.** The test split is not used for tuning. When a test run fails, the failure is kept as the official result and the fix is measured separately.

### Two test runs, both kept

**T-26 (first held-out run) failed.** 8 invoices died on provider rate limits because each workflow instance throttled itself, unaware of the others. One of them was the original of a planted duplicate — so the duplicate passed as clean: a false approval. Two fixes came out of it: a rate limit shared across the whole batch, and a new rule that *a failed document can never help another invoice get approved* (invoices from the same supplier wait on hold until the failed document is reprocessed). Because I had now read the test split, it was retired and a fresh one generated.

**T-26b (fresh split) found a real weakness.** One invoice billed a laptop at 28% — a GST slab abolished on 22 September 2025. The invoice layout prints no per-line rate, so Concord checks whether *any* valid combination of slabs reproduces the printed tax. By coincidence, one of 65,536 combinations landed within the ₹1 tolerance (24 paise off). The tolerance was replaced with a bound derived from the rounding maths (≈1 paise per line, keeping ₹1 for vendors who round tax to the rupee). The official T-26b result keeps the failed gate; a [post-fix re-score](docs/evals/t26b/) — clearly labelled *not held-out* — passes it.

## Architecture

```mermaid
flowchart LR
  U[Browser<br/>React Router SPA] -- REST + WebSocket --> W[Cloudflare Worker<br/>Hono API + static app]
  W --> A[BatchAgent<br/>Durable Object]
  A -- fan-out --> I[Reconcile instance<br/>one per document]
  A -- fan-out --> M[Reconcile instance<br/>one per PO group]
  A -- fan-out --> E[Reconcile instance<br/>one per exception invoice]
  I -- read PDF --> G[Gemini via AI Gateway]
  E -- explain --> G
  I & M & E --> C[packages/core<br/>GSTIN, tax, matching, routing]
  C --> D[(D1<br/>invoices, spans, decisions, audit)]
  E -- policy retrieval --> V[(Vectorize<br/>+ Workers AI embeddings)]
```

**Decisions that matter:**

- **The model never decides.** It extracts fields and writes explanations. Status, amounts at risk, exception codes and the required approver all come from `packages/core` — pure TypeScript with no I/O.
- **Every number is grounded.** An extracted value is accepted only if it normalises in full from the PDF span the model cites. Anything else becomes a `FIELD_UNVERIFIED` exception and goes to a person.
- **Money is integer paise.** Quantities are milli-units, rates are basis points. No floats anywhere in the decision path.
- **Real Indian AP rules.** GSTIN mod-36 check digits, effective-dated GST slabs (0/5/18/40% since 22 Sep 2025), CGST/SGST vs IGST by place of supply, line matching by the Hungarian algorithm.
- **Fan-out workflows.** One workflow instance per document, per PO group and per exception keeps each instance inside the platform's subrequest limits.

## Built entirely on free tiers

| Limit | How Concord stays inside it |
| --- | --- |
| Gemini Flash-Lite: 15 requests/min, 500/day | Batch-wide rate limiter, per-batch request budget, Workers AI fallback, AI Gateway caching |
| Durable Objects: 100k rows written/day | Live state kept in memory and flushed at most every 2 s (~260 rows per batch, measured, down from ~1,400) |
| D1: 100k rows written/day | Indexed reads, `WITHOUT ROWID` tables, daily sample cap derived from measured cost |
| Public demo traffic | Sample batches replay recorded model responses and run in an isolated scope, so visitors cost no quota and never see each other's data |

## Repository

```text
apps/api          Worker: Hono routes, workflows, BatchAgent, LLM calls, storage
apps/web          React Router SPA (landing, Drop, Live, Queue, Review, Issues, Ask)
packages/core     Pure rules: normalisation, GSTIN, GST, matching, routing, decisions
packages/contracts  API types + OpenAPI (frozen, versioned: contracts-v1.3.0)
datagen           Python synthetic data generator + independent oracle
evals             Python eval runner and scorer
scripts           Eval gate, imports, replay checks, deploy helpers
docs/decisions    48 decision records
```

## Running locally

```bash
pnpm install
pnpm check                         # lint, types, all tests
pnpm --filter @concord/web dev     # UI on fixtures, no backend needed
uv run datagen --seed 42          # once: generate the dev split (about 6 minutes)
pnpm tsx scripts/eval-gate.ts      # re-score the committed baseline (0 model requests)
```

## Limitations

- **Synthetic data only.** No real invoices have been run through it; the free Gemini tier may use inputs for training.
- **A label citation goes to review.** The model sometimes cites the label ("Total due") instead of the value next to it. Grounding refuses it and a person checks — safe, but a false exception.
- **The no-PO rate check can still be fooled by coincidence**, just far less often than before.
- **No ERP export.** Approved invoices stay in Concord.

---

UI design inspired by Assay.

Licence: MIT.
