# 0030: T-19 match and route steps

Date: 2026-12-26

## Context
T-19 adds the match and route steps to the pipeline (PRD M3). The rules stay in `packages/core`; the pipeline only builds inputs and stores results.

## Decisions
- Groups are `po:{poId}` or `vendor:{gstin|none}`. A group is evaluated across batches, in (date, id) order, with `evaluateSequence`, so duplicates and cumulative PO limits see earlier invoices.
- Matching runs with token Jaccard only. Embedding similarity (`s_desc`) is not wired; that needs Workers AI, which is on the ask-first list.
- `vendorHasBank` is always true in the pipeline, so a missing payee field is critical (`PAYEE_MISSING`).
- `FIELD_UNVERIFIED` subjects are `field:name` or `line:N`. Lines are unverified when quantity or unit price rows have `grounded=0`.
- Line tax comes from the extracted `taxPaise` when present, else it is computed.
- Auto-approval writes a `decisions` row by `system:policy`.
- Stale open exceptions of a re-evaluated invoice are deleted; waived and resolved ones are kept.
- TAX_MATH_ERROR fires on a null or unverified grand total (c_0039 in the dev run). Open: suppress it (a PRD change to firing semantics) or keep it.

## Not done
- Failure-stage tagging and the matching CPU measurement.

## Evidence
`apps/api/test/pipeline-dataset.test.ts`: all 160 dev invoices through the real pipeline with the oracle model reach their labelled status and exact exceptions; 0 false approvals.
