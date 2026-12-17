# 0017: T-10 normaliser rules

Date: 2026-12-17

## Context

T-10 left two PRD wordings open: the case of the unit of measure, and how an invoice number keeps its digit runs apart when separators are stripped. Stripping every separator first made `12/007` and `12007` collide in spirit, and per-run zero removal made `12/007` become `127`.

## Decisions

- **UOM is uppercase** (`2.5 kg` becomes `2500 KG`). The generator and POs use uppercase. The PRD example is updated.
- **Invoice number:** uppercase; drop leading zeros within each digit run (an all-zero run keeps one `0`); drop separators between letters and digits; keep a single `-` between two adjacent digit runs. `INV/0042` is `INV42`, `inv-42` is `INV42`, `12/007` is `12-7`, `1/27` is `1-27`, `INV/26-27/0042` is `INV26-27-42`.
- **Consequence:** the output fixes the digit-run sequence, so two inputs whose digit-run sequences differ can never normalise to the same value. A property test checks it (2,000 runs).
- **Generator:** `normalise_invoice_number` in `datagen/inject.py`, the independent copy in `datagen/tests/oracle.py` and the TypeScript normaliser agree on every invoice number in the dataset (a test). `reformat_invoice_number` keeps digit runs apart. Within one vendor, two invoice numbers collide only when the second is a labelled `duplicate` (a test). Across vendors the same number does collide by design (shared formats), which is why the duplicate rule is per vendor.
- **Golden digests:** the reformatting changed the labels (not the masters). Generator version is 0.3.2 and the digests are re-pinned. Masters are byte-identical, so no re-import is needed for this.
- **Staging safety rule:** destructive staging SQL always needs the SQL shown and an explicit OK, per statement batch (added to CLAUDE.md).
