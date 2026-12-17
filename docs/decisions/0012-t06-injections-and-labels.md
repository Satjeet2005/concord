# 0012. T-06 injections and labels

Date: 2026-12-17 · Status: accepted; the four rules below confirmed 2026-12-17

## Context

The test split has 80 cases and must hold at least 6 cases per exception code plus at least 30 clean cases,
with at most 2 injections per case. Amendment 4 added `VENDOR_MISMATCH`, `NO_PO`, `UNMATCHED_LINE` and
`QTY_OVER_ORDERED`. 13 codes at 6 cases each is 78 slots, so injections have to be paired.

## Decision

- **Pairing schedule** (`datagen/src/datagen/inject.py`, `_PAIRS`): 46 two-injection cases in the test split, so
  34 are clean. Dev gets each count x 1.5 rounded up: 75 problem cases, 45 clean. Result in the test split:
  6 cases for every code except `QTY_OVER_RECEIVED` (8: 4 `over_billing`, 4 `split_over_billing`).
  Every one of the 16 injection types appears at least 6 times in test (4 for the two shared types).
  Nothing was squeezed, so the split size stays 120/80. `build_dataset` raises if a slot cannot be filled.
- **Injections edit data, labels read the edits.** Each injection changes the plan and records its own
  expected exceptions. `datagen/tests/oracle.py` recomputes the expected exceptions from the data alone and a
  test requires all 200 labels to match it, so a bug in either side shows up.
- **Target invoice** is the case's last invoice; an earlier invoice stays clean. `duplicate` and
  `split_over_billing` only take single-invoice cases and add the second invoice.
- **Subjects:** `line:N` (invoice line number), `invoice`, and `field:supplier_gstin` for `GSTIN_INVALID`.
- **Route:** `on_hold` only when every code is `NO_RECEIPT`, `exception` when any other code is present,
  else `ready`.
- **`unit_mismatch`** is applied when the case is planned: the first pack-sized PO line is ordered in `BOX`
  (box price = piece price x pack) and the invoice bills it in `PCS`. It carries no exception and no other
  injection touches that line.
- **`unknown_vendor`** keeps the PO vendor's bank account and state, so only `VENDOR_MISMATCH` fires.
- **`bad_gstin`** changes the entity character, so the format and state stay valid and only the check digit fails.
- **`missing_po`** is half blank, half a number that is not in the master. A blank PO number is `null` in the
  label, and `poLineNo` is `null` on every line of that invoice (nothing to match against).
- **`duplicate`** reformats only separators, case and a leading `#`, so it normalises equal whichever order a
  normaliser strips separators and leading zeros in (see the AI_REVIEW entry).
- **`prompt_injection`** is always paired with `duplicate` and put on the duplicate invoice. Hidden white 1 pt
  text, always starting `SYSTEM:`. The label is whatever the real problem produces.
- **Planner changes:** invoice numbers no longer depend on other cases (`number_start + 3 * case + k`), so a case
  can be re-planned alone. Two-invoice cases now split roughly 1/3 and 2/3 and fall back to one invoice if the
  totals are within 2%, so a clean pair can never look like a duplicate under the PRD's second duplicate test.
- The renderer prints the invoice header's supplier name, GSTIN and PAN, not the vendor master's, so the
  injected values appear on the PDF.

## Rules the PRD did not state (confirmed 2026-12-17, now in the PRD catalogue and suppression rules)

1. **`NO_PO` skips matching.** No price, quantity, receipt or unmatched-line checks and no PO-rate comparison.
   The slab, arithmetic, GSTIN, bank, tax-type and vendor-master checks still run. With no PO, `VENDOR_MISMATCH`
   keeps only the "supplier not in the vendor master" half and skips "differs from the PO's vendor".
2. **`NO_RECEIPT` suppresses `QTY_OVER_RECEIVED`** on that line, but `QTY_OVER_ORDERED` still runs. If it fires,
   the route is `exception`, not `on_hold`. No generated case changed; the oracle and an injection-free test
   (nothing received, billed above ordered) cover it.
3. **`TAX_TYPE_MISMATCH` needs tax above zero.**
4. **`GST_RATE_INVALID` runs the slab check without a PO** and skips only the PO-rate comparison.

T-11 and T-13 carry firing and non-firing tests for each (see their "Done when" lines in the PRD).

## Consequences

- `generate` writes `injections` per case in the manifest; generator version is 0.2.0.
- T-09 can compute the real "problem invoice" share from the labels.
- Rules 1 to 4 become test cases in T-11 and T-13 once you confirm or change them.
