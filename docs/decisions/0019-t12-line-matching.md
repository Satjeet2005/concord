# 0019: T-12 line matching

Date: 2026-12-17

## Decisions

- **Integers, not floats.** Parts are 0..10000, the weighted score is parts per million, the floor is 550,000, and the Hungarian cost is 1,000,000 minus the score. Brute-force equality and tie-breaks are therefore exact. The only float is the injected cosine, which is rounded to an integer part immediately.
- **Injected similarity.** `matchLines(inv, po, { cosine })` and `pairScore(inv, po, cosine)` take `(a, b) => cosine in [-1, 1]`. `packages/core` makes no embedding call. Tests use a token-overlap fake.
- **Tie-break.** `assign` adds a perturbation below the cost unit, so the answer is the lexicographically smallest optimal assignment (row 0 takes the lowest column it can, then row 1). A BigInt Hungarian keeps this exact up to n = 50 (the PRD's PO limit). Both sides are sorted by line number first; shuffling input never changes the result (property test).
- **Unit conversion** (`matching/units.ts`): PCS, NOS and EA are one family; BOX and PKT convert to and from counts using the PO line's `pack_size_milli`; KG/G and L/ML scale by 1000; BOX against PKT, a missing or zero pack size and unknown units cannot be converted and score 0 on price and quantity. Quantity and price move in opposite directions (`mulDivRoundHalfUp`). An unprinted invoice unit is taken to be the PO's. Pieces to boxes and back round-trips exactly for whole-piece pack sizes (property test).
- **Second pass** joins an unmatched invoice line to a PO line that is already taken only when the normalised SKUs are equal and non-empty, and flags it `split: true`.
- **Open quantity:** superseded by decision 0020. T-12 first took `openQtyMilli` from the caller; T-13's dataset check showed that was wrong, so `s_qty` now scores on the ordered quantity.
- **Property tests that wait for T-13:** "across any sequence of invoices, matched quantity above accepted quantity always raises an exception" needs receipts and running totals, so it lands with T-13. The other five Line matching properties are in T-12.
- **Dataset check:** `datagen/src/datagen/matching_fixture.py` writes all 160 dev invoices (lines, PO lines, labelled PO line per invoice line) to `packages/core/test/fixtures/matching-dev.json`. A Python test keeps it current; a TypeScript test requires the assignment to equal the label for every invoice with a PO. Dev only.
- **Gap found:** no generated dev invoice has two lines on one PO line (`split_over_billing` splits across invoices), so the second pass is covered by unit and property tests but not by the dataset. Proposal for the user: add an injection for it, or accept the coverage.
