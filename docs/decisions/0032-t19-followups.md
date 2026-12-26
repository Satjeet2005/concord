# 0032: unverified totals suppress TAX_MATH_ERROR; Jaccard only for line matching

Date: 2026-12-26

## Decisions
1. `FIELD_UNVERIFIED` on a header total (`grandTotal`, `taxableTotal`, `cgstTotal`, `sgstTotal`, `igstTotal`) suppresses the `TAX_MATH_ERROR` checks that read that total (`taxable_sum`; header `cgst_sgst`; `total`). Line-level checks still run. Same pattern as quantity and price. PRD suppression list updated. Firing and non-firing tests in `packages/core/test/rules/gst-rules.test.ts`. Re-check on the two @v4 reports (no model calls): `TAX_MATH_ERROR` precision 91.7% to 100%, recall 100%, 0 false approvals. c_0039 still routes to `exception`, now only through `FIELD_UNVERIFIED` (a person should look at an unreadable total).
2. PRD deviation: `s_desc` uses token Jaccard only; embeddings are used for policy RAG only. Jaccard already matches 100% of dev lines (decision 0019). No Workers AI call in matching.
3. `CLOUDFLARE_ACCOUNT_ID` is not a secret: it is a staging var in `wrangler.jsonc`. Secrets on staging (names): `AI_GATEWAY_TOKEN`, `CI_TOKEN`, `GOOGLE_GENERATIVE_AI_API_KEY`, `HASH_PEPPER`.
4. Failure-stage tagging and the matching CPU measurement move to T-26.
