# 0018: T-11 GST rules

Date: 2026-12-17

## Context

T-11 covers `GSTIN_INVALID`, `TAX_TYPE_MISMATCH`, `GST_RATE_INVALID` and `TAX_MATH_ERROR` as pure functions in `packages/core/src/rules/gst.ts`. The PRD table is silent on a few amounts and inputs.

## Decisions

- **Exact arithmetic.** `mulDivRoundHalfUp(a, b, d)` uses BigInt, because `qty_milli x price` and `taxable x rate_bp` can pass 2^53 (999,999,999 x 999,999,999 does). It throws rather than return an unsafe result.
- **Amount at risk** where the PRD table is silent: `TAX_MATH_ERROR` is the largest gap among the failed checks (one exception per invoice; `facts.failedChecks` names all). `GST_RATE_INVALID` is the tax difference at the PO rate when the rate differs from the PO line, and the line's tax when only the slab check fails. `GSTIN_INVALID` and `TAX_TYPE_MISMATCH` use total GST, falling back to the line taxes when the header printed none.
- **Subjects:** `field:supplier_gstin`, `field:buyer_gstin`, `invoice`, `line:N`, matching the generator's labels. An absent or empty buyer GSTIN is not `GSTIN_INVALID` (a missing field is `FIELD_UNVERIFIED`).
- **Inputs:** a normalised invoice (`NormInvoice`, `NormLine`) and, for the rate rule, a map from invoice line number to the matched PO line's rate, or `null` with no PO. The tolerance (`taxRoundingPaise`, 100) is passed in from the policy, never a constant.
- **CGST/SGST check** runs on the header and on each line, only where IGST is 0 at that level. One paisa of odd-tax split is inside the tolerance.
- **Dataset check.** `datagen/src/datagen/rules_fixture.py` writes all 160 dev invoices (normalised) with their labelled GST codes to `packages/core/test/fixtures/gst-rules-dev.json`; a Python test keeps it current and a TypeScript test requires the rules to fire exactly the labelled codes on every one. Dev only: the test split is never used to build rules.
- **Not in T-11:** `VENDOR_MISMATCH` (needs the vendor master) is T-13, with `NO_PO` and the other suppression rules. The T-11 "Done when" sentence mentions it; its firing and non-firing tests belong with that rule.
