# 0020: T-13 evaluator

Date: 2026-12-17

## Context

T-13 adds receipts, running totals, duplicates, bank change, `VENDOR_MISMATCH`, `NO_PO`, `UNMATCHED_LINE`, `PRICE_VARIANCE`, quantity codes and every suppression rule, as `evaluateInvoice` and `evaluateSequence` in `packages/core/src/rules/evaluate.ts`.

## Decisions

- **s_qty scores on the ordered quantity (user decision, 2026-12-17).** The PRD scored on open quantity (ordered minus billed-to-date). The dataset check showed that once a PO line is fully billed, a later invoice line with no SKU scores 0.47, falls under the 0.55 floor and comes out `UNMATCHED_LINE` instead of a quantity code (dev case c_0135/invoice_2, a labelled duplicate); an over-billed no-SKU line would hide the same way. Scoring on ordered quantity fixes it. `PoLine.openQtyMilli` is gone. The cost is the steering of a second invoice toward a different PO line with the same SKU, which no dev case needs. A regression test pins the weak-line case.
- **`DUPLICATE_INVOICE` suppresses `NO_RECEIPT` as well as the two quantity codes.** The PRD says "quantity codes"; the independent oracle also drops `NO_RECEIPT` on a duplicate, and a hold on receipts is noise on an invoice that is already a block. A duplicate still adds its quantity to the running totals and still raises `PRICE_VARIANCE`. Flagged to the user as a PRD wording choice.
- **Inputs.** `EvalEnv` (PO or `null`, vendor master by GSTIN with bank hash, policy numbers, optional cosine), `EvalState` (billed-to-date by PO line, earlier duplicate candidates), `EvalInvoice` (normalised number, bank hash, lines with SKU, HSN, description, UOM). `evaluateSequence` sorts by (invoice_date, id), carries the state, and ignores rejected invoices for both billed totals and duplicate sources.
- **`BANK_CHANGED` compares with the PO's vendor** when there is a PO, otherwise with the master vendor for the supplier GSTIN, so a bad GSTIN cannot hide a changed account. A missing bank account is not `BANK_CHANGED` (that is `FIELD_UNVERIFIED`).
- **Amount at risk where the PRD says "plus tax":** `PRICE_VARIANCE` is |price gap| x quantity (PO units) plus tax at the line rate; `QTY_OVER_RECEIVED` and `QTY_OVER_ORDERED` are excess quantity (capped at this invoice's quantity) x invoice price plus tax; `UNMATCHED_LINE` is taxable plus tax; `NO_RECEIPT` is 0.
- **A matched pair that cannot be unit-converted** raises `UNMATCHED_LINE` with `reason: UNIT_UNCONVERTIBLE`.
- **FIELD_UNVERIFIED** is raised by extraction (T-17). The evaluator only takes the unverified line fields as input, to suppress that line's `PRICE_VARIANCE` and quantity codes.
- **Goldens:** 24 hand-written invoices in `packages/core/test/rules/golden.test.ts`, written from the PRD and not from the generator, including two that bill one PO line across two invoice lines (same description repeated; different description, same SKU): both match the same PO line through the second pass, flagged as a split, quantities summed for the running totals.
- **Dataset check:** `datagen/src/datagen/evaluate_fixture.py` writes all 160 dev invoices with PO, accepted quantities and every labelled exception to `packages/core/test/fixtures/evaluate-dev.json`; the TypeScript test runs `evaluateSequence` per case with the real policy file and requires exactly the labelled exceptions. It normalises invoice numbers in TypeScript from the raw text, so the cross-language rule is exercised too. Dev only.
