# AI_REVIEW.md

A log of times a test, type check or review showed that AI-written code was wrong. Entries are drafts until the
repo owner confirms them; an agent never marks one confirmed.

## Entry template

Copy this block to the top of the list below.

```markdown
### YYYY-MM-DD · T-NN · short title

- status: confirmed
- ticket: T-NN
- what the code did: (the wrong behaviour, in one or two sentences)
- how it was caught: (test, type check, review, eval; name it)
- test added: (path and test name that now guards it)
```

## Entries

### 2026-12-17 · T-05 · "partial delivery" counted rejected goods

- status: draft
- ticket: T-05
- what the code did: the case planner set `partial_delivery` when accepted quantity (received minus rejected) was below ordered, so 109 of 200 cases (54%) were "partial" instead of the PRD's 30%.
- how it was caught: `test_mix_of_cases_matches_the_prd_proportions` failed (109 > 80).
- test added: that test (`datagen/tests/test_plan.py`); the flag now compares received to ordered.

### 2026-12-17 · T-04 · catalogue synonym identical to the PO description

- status: draft
- ticket: T-04
- what the code did: the `TBL-CAF` SKU listed "Cafeteria Table 4 Seater" as an invoice synonym, the same text as its PO description. Matching tests would have seen no description gap for that SKU.
- how it was caught: `test_each_sku_has_two_or_three_distinct_synonyms_that_differ_from_the_po_description` failed.
- test added: that test (`datagen/tests/test_catalogue.py`); the synonym was reworded.

### 2026-12-17 · T-04 · miscounted string length in a GSTIN test

- status: draft
- ticket: T-04
- what the code did: a test expected `gstinCheckChar('29AABCN4821K1Z')` to throw as "too short", but that string is exactly 14 characters, so it is valid input. The implementation was right; the test was wrong.
- how it was caught: running the new test file before the implementation was trusted.
- test added: the same test now uses a 13-character and a 15-character string (`packages/core/test/gstin.test.ts`, "rejects input that is not exactly 14 characters").

### 2026-12-17 · T-01 · tests used Node-only APIs and a wrong import style

- status: draft
- ticket: T-01
- what the code did: the first versions of the API and core tests used `node:fs`, `import.meta.url` and a default import of `fast-check`, none of which type-check in this project (no `@types/node`, ESM-only `fast-check`).
- how it was caught: `tsc -b` inside `pnpm check` failed with TS1192, TS2591 and TS2339.
- test added: no new test; the tests were rewritten to import JSON and `?raw` files and to use `import * as fc`, and `pnpm check` now stays green.
