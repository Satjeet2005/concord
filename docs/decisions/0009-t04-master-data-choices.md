# 0009. T-04 master data choices

Date: 2026-12-17 · Status: accepted (PRD silent; proposed during T-04)

## Decisions

- **State codes.** `GSTIN_STATE_CODES` (TypeScript) and `STATE_CODES` (Python) hold the same 38 codes: 01 to 24, 26, 27,
  29 to 38, 97 and 99. 25 (merged into 26 in 2020) and 28 (the retired Andhra Pradesh code) are treated as unknown, so
  `GSTIN_INVALID` fires on them. A test compares the two tables.
- **Check-digit agreement.** The cross-language test uses a shared fixture of 1,000 GSTINs
  (`packages/core/test/fixtures/gstin-cross-language.json`), written by `uv run python -m datagen.gstin_fixture --write`.
  The Python test regenerates it and fails if it is stale; the TypeScript test checks the same answers. No Node is run from Python.
- **Vendors.** 40 vendors, 5 in each of 8 states (29, 27, 07, 33, 24, 36, 09, 19), company PANs (4th letter C), GSTIN entity
  digit 1. Each vendor carries a synthetic plain bank account number; the API hashes it on import (0007, item 11).
  Ids are deterministic ULID-shaped hashes (`ven_` plus 26 characters).
- **Catalogue.** 120 SKUs, 20 in each of 6 categories, whole-rupee prices that vary with the seed. Rates follow the
  post-22-Sep-2025 slab set (0, 5, 18, 40%). Which item gets which rate is made up for test data and is not tax advice.
- **Output.** `uv run datagen --seed 42` writes `datagen/out/vendors.json` and `datagen/out/catalogue.json`. T-05 moves
  them under `datagen/out/{split}/masters/`.
