# 0025. T-17 extraction: offline gate, gateway wiring, derived tax totals

Date: 2026-12-18 · Status: accepted (user decisions)

## Decisions

- **The accuracy gate runs offline.** `scripts/eval-extract.ts` runs the real parse and extraction code against the dev labels with the user's Gemini key, through the AI Gateway so reruns hit the cache. Dev split only (it refuses `test`), throttled to 12 requests a minute, stratified `--slice N`, stops cleanly on quota errors. The gateway cache check (second sample run adds no `model_usage` requests) moves to T-18, when the pipeline exists on staging.
- **Gateway:** `https://gateway.ai.cloudflare.com/v1/{account}/{gateway}/google-ai-studio/v1beta`, authenticated with `cf-aig-authorization: Bearer {AI_GATEWAY_TOKEN}`. The cache status header (`cf-aig-cache-status`) is read from each response; a cache hit is logged and does not count toward `model_usage`.
- **Packages:** `ai` 7.1.9 and `@ai-sdk/google` 4.0.143, nothing else (the Workers AI fallback needs a provider package that is not approved yet, so `llm/call.ts` skips a model it cannot build).
- **`landscape_hsn` tax totals:** the model extracts the HSN summary rows as cited fields; `packages/core` sums a column into the invoice-level CGST, SGST or IGST only when that total came back null. The field carries `derived: true`, its citation is the union of the summed rows' spans, and it is grounded only if every summed row is grounded. `CitedValue.derived` is part of the API contract.
- **`NULL_WITH_SPANS`** is a third grounding failure: a null value that still cites spans.
- **Critical fields:** invoice number and date, supplier GSTIN, the five header totals (taxable, CGST, SGST, IGST, grand total; the PRD says "the four totals" and lists five fields, so all five), and each line's quantity and unit price.

## Addendum 2026-12-18: oracle at 100%, one exclusion, gate wording

- `eval-extract --oracle` answers from the labels and must score 100% on every counted field (exit 2 otherwise); `apps/api/test/extract-oracle.test.ts` runs it on the five layout fixtures. Any miss is a scoring, normalisation or grounding bug. All 160 dev invoices score 100% (7,726 values).
- One exclusion, shown in every report: `line.gstRate` on the `tally` layout (146 values). None of the 31 dev tally invoices prints a per-line GST rate (`parse-dataset.test.ts` checks this), so no reader can extract it.
- Gate wording: the script exits 0 only when accuracy is at least 0.95, no fields are missing from the run, and every field that failed grounding either raises FIELD_UNVERIFIED (critical) or was nulled, on any field of any invoice; invoices with no FIELD_UNVERIFIED must have zero ungrounded fields.
- Open: the tally exclusion is a product gap, not only a scoring one; see the T-17 report.
