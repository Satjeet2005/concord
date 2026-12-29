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

## Path 3: tally invoices with no PO (approved 2026-12-18)

The two dev tally invoices that expect `GST_RATE_INVALID` (c_0106 and c_0153, each a stale 28% or 12% on one line) also have `NO_PO`. Path 1 does not fit (blended 18.19% and 17.62%) and path 2 cannot run without PO rates, so neither fires. Path 3 covers them: with no PO, fire `GST_RATE_INVALID` (subject `invoice`) when no assignment of valid slabs to the lines reproduces the printed tax within ₹1. It enumerates the slab assignments in two halves and compares sorted sums (meet in the middle), so 10 lines cost at most 2 x 3,125 sums. **Cap:** only for invoices of at most 10 lines; above that the evaluation result carries `notEvaluated: 'rate check not evaluated (too many lines)'` and nothing fires (a 40-line invoice returns in a few milliseconds). Amount at risk is the gap to the closest tax the slabs can give; facts carry `printedTaxPaise`, `closestTaxPaise`, `linesChecked`, `validRatesBp`. It misses an invalid rate whose tax happens to equal some valid combination (it can miss, it cannot raise a false alarm: any valid-slab invoice has a matching assignment, tested as a property).

**Evidence.** Simulating every dev invoice as no-PO and rate-less, path 3 fires on 9, all labelled `GST_RATE_INVALID`, none of the other 151; it fires on the two that motivated it (c_0106, c_0153). The longest dev invoice has 9 lines.

**Labels.** The generator labels a `stale_rate` on a tally invoice with subject `invoice` (generator 0.3.3, golden digests re-pinned; masters are byte-identical, so no re-import). In the dev split exactly two label files changed, each by one line: c_0106 and c_0153, `GST_RATE_INVALID` subject `line:1` to `invoice`. The test split's labels change by the same rule (the rule is by layout; nothing was tuned on the test split). The evaluator takes `ratesPrinted: false` for a tally invoice; the dataset tests feed it that way, so the full evaluator raises exactly the labelled exceptions on all 160 dev invoices.

## Amendment (2026-12-29, T-35): a tighter bound for the no-PO search

**Found by the held-out split.** In T-26b, c_0023 (a tally invoice dated 2026-09-08 with no PO and a stale 28% on its laptop line) was not flagged. The slab table was right (0/5/18/40 from 22 Sep 2025). Path 3 asks whether any assignment of valid slabs reproduces the printed tax within `taxRoundingPaise` (₹1), and for 8 lines one did by coincidence: (0, 40, 18, 40, 5, 0, 0, 0)% gives 11,798,360 paise against 11,798,384 printed, 24 paise apart. Of the 4⁸ assignments exactly one lands that close.

**Change.** For the no-PO combination search only, the tolerance is one paise a line (never more than the policy value), instead of ₹1. Each line rounds half-up (at most half a paise off) and the CGST/SGST split adds at most a paise, so a vendor that prints paise is explained within that bound; the old ₹1 is far wider for an invoice with many lines. `taxRoundingPaise` is unchanged everywhere else (TAX_MATH_ERROR, path 1, path 2).

**Guard.** If every printed CGST, SGST and IGST total is a multiple of 100 paise, the vendor rounds its tax to the rupee, and that invoice keeps ₹1.

**Remaining limit.** A coincidence can still happen: a stale rate whose tax lands within the (now much smaller) bound of some valid mix still passes. The check can still miss, and still cannot raise a false alarm (any valid-slab invoice has a matching assignment: property test). A whole-rupee vendor keeps the old exposure. On the stored T-26b rows only c_0023 changed (2 invoices go through path 3, the other stays quiet). On dev: gate and downstream-check unchanged (0 false approvals, 100% precision and recall per code); the dataset test counts 10 firing invoices instead of 9, all labelled.
