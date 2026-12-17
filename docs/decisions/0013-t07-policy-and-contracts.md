# 0013. T-07 policy, policy JSON and vendor contracts

Date: 2026-12-17 · Status: accepted

## Decision

- **One source, two forms.** `datagen/src/datagen/policy.py` builds `ap_policy.md` and `ap_policy.json` from the
  same constants, so they cannot disagree. The files are committed in `apps/api/config/policy/` (the seed for KV
  `config:policy` and the fixture the API tests read). `uv run python -m datagen.policy --write` refreshes them;
  a Python test fails if the committed copies are stale. `generate` also writes both into `out/{split}/policy/`.
- **Values equal the PRD defaults:** price ±2%, 0 units over received, rounding ₹1 (100 paise), duplicate window
  30 days, clerk up to ₹1,00,000, manager up to ₹10,00,000, CFO above, bank change needs manager or above,
  auto-approve 0. The JSON shape is exactly the PRD's; I added no keys.
- **Clause ids.** Policy clauses are `AP-N.M`, one `### AP-N.M Title` heading each, under `## N. Section`
  headings that carry no text. A section heading is always followed directly by its first clause, so a chunker
  can split on `###` and get one clause per chunk. 8 sections, 24 clauses. The ids the JSON cites are pinned
  by a test: AP-4.2, 4.3, 5.1, 6.1, 7.1, 7.4, 8.2. Never renumber a published clause; add a new number.
- **Schema.** `PolicyConfig` in `packages/contracts/src/policy.ts` (strict: unknown keys fail; clause ids must
  look like `AP-4.2`; money and quantities are integers; tiers run clerk, manager, cfo with rising limits and
  the open tier last). `policySources(policy)` lists the clauses a policy cites.
- **Integration test** (`apps/api/test/policy.test.ts`): the JSON passes the schema, holds the PRD defaults, and
  every rule's `source` is a clause with text in the markdown.
- **Vendor contracts.** One markdown file per vendor (all 40, in both splits): `out/{split}/contracts/{vendorId}.md`.
  Clauses are `CT-N.M`. The rate card is `CT-3.1` to `CT-3.6`, one clause per catalogue category, a table of
  SKU, description, unit, pack and price. Prices are the planner's `contract_price_paise`, so every PO line
  price equals its vendor's contract price (a box-ordered line is the piece price times the pack).
- **Validity.** Each contract runs one year from a vendor-specific start between 1 Apr and 2 Jul 2026. Every
  PO is dated 1 Aug to 30 Sep 2026, so all fall inside every term. Tests check this for all 200 cases.
- **A price_variance label now names its clause:** `params.contractClause`, for example `CT-3.2`. A test checks
  that clause exists in the vendor's contract and lists the SKU at the PO price.

## Notes for later tickets

- The 15-day hold for a missing receipt is in the markdown (AP-7.3) but not in `ap_policy.json`, because the
  PRD's JSON has no field for it. T-14 can read 15 from the clause, or you can approve adding
  `receiptHoldDays` to the JSON and schema.
- Largest clause is 1,328 characters, about 330 tokens at 4 characters per token. A rate-card table of codes
  and digits may tokenise denser, perhaps 450 to 500, still under the 512-token limit of bge-base. T-20 should
  measure, and may split a rate card in two if needed.
- All documents say they are synthetic. Vendors and the buyer are fictional.
