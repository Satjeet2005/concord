# 0026: GST rate on invoices that print none (tally layout)

Date: 2026-12-18

## Context

The `tally` layout prints no GST rate on any line: none of the 31 dev tally invoices has a `%` or `@ rate` span (`parse-dataset.test.ts`). Tax appears only as invoice-level Output CGST, SGST or IGST. The rate rules need a rate per line, so without a rule the oracle could not score `line.gstRate` and `GST_RATE_INVALID` could not fire on a tally invoice. 80 of 146 labelled tally line rates are on single-rate invoices; 66 are on 12 multi-rate invoices (10 with two rates, 2 with three).

## Decision

1. **Single implied rate** (`impliedSingleRate`, `finishExtraction` with the policy). When every line's rate is absent and the invoice date, every line's taxable value and at least one tax total are grounded, take Σ tax ÷ Σ taxable. If, within `taxRoundingPaise` (₹1, from the policy), exactly one slab valid on the invoice date fits (more than one fitting, as on a tiny invoice, counts as no fit), that slab is every line's rate: `derived: true`, citation the union of the tax-total and line-taxable spans, confidence the lowest of them. Line-level rate rules run on it unchanged.
2. **No single slab fits** (`gstRateFromTotals`). When the invoice has a PO and every line matched a PO line, expected tax is Σ round(line taxable × PO-line rate); if it differs from the printed tax by more than ₹1, one `GST_RATE_INVALID` with subject `invoice`, severity review, amount at risk the difference, and facts `reason: TAX_TOTAL`, `invoiceDate`, `expectedTaxPaise`, `printedTaxPaise`, `differencePaise`, `derivation` (the per-line taxable and PO rate used). It does not run with no PO or an unmatched line (`UNMATCHED_LINE` covers that).
3. **Scoring.** A derived rate is scored like any extracted value, so a wrong one counts. A tally line rate left null (multi-rate invoice) is excluded from the denominator and listed in the report.

## Evidence

- All 160 dev invoices, simulated as if no rate were printed (`implied-rate-dataset.test.ts`): path 1 never picks a slab that differs from the labelled rates (97 derive); path 2 fires on 5 invoices, every one labelled `GST_RATE_INVALID`, and is quiet on the other 155.
- Oracle on dev: 100% on 7,806 counted values, 80 derived tally rates all correct.

## Open: tally invoices with no PO

The two dev tally invoices that expect `GST_RATE_INVALID` (c_0106 and c_0153, each a stale 28% or 12% on one line) also have `NO_PO`. Path 1 does not fit (blended 18.19% and 17.62%) and path 2 cannot run without PO rates, so neither fires. A third path would cover them: with no PO, fire `GST_RATE_INVALID` (subject `invoice`) when no assignment of valid slabs to the lines reproduces the printed tax within ₹1 (computed on both: none does; 16,357 and 16 combinations tried). Their labels say subject `line:N`; they would change to `invoice`. Not built; waiting for a decision.
