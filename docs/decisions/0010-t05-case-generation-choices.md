# 0010. T-05 case generation choices

Date: 2026-12-17 · Status: accepted (PRD silent or ambiguous; proposed during T-05)

## Decisions

- **Clean cases only.** T-05 plans 200 problem-free cases (120 dev, 80 test, chosen by a seeded shuffle). Labels already
  carry `injections: []`, `expectedExceptions: []`, `expectedRoute: "ready"`; T-06 applies injections to a plan before
  rendering and rewrites the label.
- **A vendor keeps its look.** Layout, date format, number grouping, decimals, currency mark and place-of-supply style
  are fixed per vendor, as real suppliers do. Across the 40 vendors all five layouts and all three marks appear.
- **Case shape.** PO of 1 to 8 lines at the vendor's contract price (92% to 108% of list, stable per vendor and SKU,
  so T-07's rate cards match). 30% of cases receive less than ordered ("partial delivery" means received below ordered,
  not rejected goods). 15% to 40% of cases have two GRNs. 25% have two invoices that split what was accepted.
  Clean invoices never bill more than accepted, so no clean case raises a quantity exception.
- **Dates.** PO between 1 Aug and 30 Sep 2026, GRN 3 to 15 days later, invoice 1 to 7 days after the last GRN. All are
  after 22 Sep 2025, so only the new GST slabs apply; the older-slab branch is covered by unit tests in T-11.
- **Tax split.** Intra-state: line tax is split CGST = tax // 2, SGST = the rest (they can differ by one paisa per
  line, inside the PRD's ₹1 tolerance). Inter-state: all IGST. Printed columns follow the tax actually charged, so
  an injected wrong tax type still prints as such.
- **Missing SKU.** 15% of invoice lines omit the SKU, but only when no other PO line shares the first four HSN digits,
  so the PO line stays identifiable. This exercises the matcher's HSN fallback.
- **Labels.** PRD shape plus two extra top-level keys, `poNumber` and `vendorId`, for the eval runner. The `fields`
  block holds normalised values (integer paise, ISO dates, state code).
- **Masters.** `datagen/out/{split}/masters/{vendors,purchase_orders,grns}.json`, with synthetic plain bank accounts the
  API hashes on import. `manifest.json` carries the counts T-08 must match.
- **Text-layer check.** `scripts/check-text-layer.mjs` opens every PDF with `unpdf` (the Worker's parser) and checks each
  page has at least 20 characters and each invoice contains its invoice number and supplier GSTIN.
  It runs from `uv run pytest -m full`, which renders all 200 cases (about 4 minutes) and is skipped by default.
- **Dependencies used.** `jinja2`, `weasyprint`, `pydantic` (Python, approved) and `unpdf` (root dev dependency, approved).

## Consequences

- WeasyPrint prints a warning that the optional `HarfBuzz-Subset` library will be required in future versions.
  It does not affect output today.
- The CI Python job does not run the `full` check: it would need Node, pnpm and pango on the runner. Adding it is a
  workflow change that I cannot verify without a push, so it is left for you to approve.
- Each invoice, PO and GRN PDF must stay under the 1,900,000-byte blob limit; the render tests assert this.
