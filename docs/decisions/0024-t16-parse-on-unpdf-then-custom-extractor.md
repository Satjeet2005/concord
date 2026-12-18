# 0024. T-16 parse on unpdf now; a custom extractor in T-16b

Date: 2026-12-18 · Status: accepted (user decision)

## Context

The free plan documents 10 ms of CPU per request and per Workflow step. Finding F1, measured on staging with unpdf (25 cold calls, one per fresh deploy, and 25 further calls, read from `wrangler tail`): all 50 calls succeeded, with cpuTime 17 to 221 ms, cold median about 90 ms, and none at or under 10 ms. The limit was not enforced today, and nothing promises it stays that way. Workers Paid is excluded by the free-only rule.

## Decision

1. **T-16 ships on unpdf** behind a `PdfTextExtractor` interface (`apps/api/src/parse/`). Span building, the 10-page cap and the text-layer check are pure code in `packages/core` and do not depend on the extractor.
2. **T-16b (before T-26)** adds a custom text-layer extractor for the Worker:
   - **Fail-closed:** anything it cannot read fails with `UNSUPPORTED_PDF`. It never returns partial or guessed text.
   - **Chain:** the custom extractor first; only on `UNSUPPORTED_PDF` does it fall back to unpdf. Each document's log line names the extractor that served it.
   - **CPU failure:** if the unpdf fallback hits a CPU limit, the invoice goes to `failed` with reason `PARSE_CPU_LIMIT`.
   - **Oracle:** unpdf stays in the Node-side test suite. Over all 694 generated PDFs the spans must equal unpdf's (same text, boxes within 1 pt) on every page.
   - **Gate:** the staging measurement is re-run with the custom extractor; done when the cold median cpuTime is 10 ms or less per layout.
3. **PRD deviation (recorded for T-16b):** the PRD says "unpdf for parsing in the Worker". After T-16b the Worker parses with the custom extractor and uses unpdf only as a fallback. A README note will say parsing supports text-layer PDFs like the generator's.

## Found while building T-16

- **`landscape_hsn` prints tax only per HSN row.** Its invoice-level CGST, SGST and IGST totals appear nowhere in the text (21 of its 23 dev invoices have a non-zero total in one of them: 13 IGST and 8 CGST with SGST). The Done-when check accepts the sum of the printed HSN rows for those three fields; T-17's extraction must derive the totals the same way, in code. Everything else is found on all 160 dev invoices.
- **New failure reasons:** `TOO_MANY_PAGES` (PRD Security: at most 10 pages) and `PDF_UNREADABLE` (corrupt, truncated or encrypted) join `NO_TEXT_LAYER`.
- **pdf.js takes ownership of the buffer it is given** (a detached buffer cannot be parsed twice), so the extractor passes a copy.
