"""An independent check on the injection labels.

`expected_exceptions` recomputes what the exception catalogue (PRD) should find from the plan's
data alone: the PO, the GRNs, the vendor master and the invoice as printed. It never reads
`plan.injections` or `invoice.expected`, so a label that disagrees points at a bug in one of them.

Assumptions the PRD leaves open (decision 0012):
- NO_PO skips PO matching: no price, quantity, receipt or unmatched-line checks, but the GST slab
  check and the arithmetic checks still run.
- NO_RECEIPT on a line skips that line's quantity checks.
- TAX_TYPE_MISMATCH needs tax above zero on the invoice.
"""

import re
from datetime import date

from datagen.gstin import check_gstin
from datagen.plan import CasePlan

VALID_RATES_BP = {0, 500, 1800, 4000}  # in force from 22 Sep 2025; every invoice here is later


def _norm_number(raw: str) -> str:
    s = re.sub(r"[/\-# ]", "", raw.upper())
    return re.sub(r"\d+", lambda m: m.group().lstrip("0") or "0", s)


def _lines_key(inv) -> set[str]:
    return {ln["sku"] or ln["description"] for ln in inv.lines}


def _is_duplicate(inv, earlier) -> bool:
    for e in earlier:
        if _norm_number(inv.header["invoice_number"]) == _norm_number(e.header["invoice_number"]):
            return True
        t1, t2 = inv.header["total_paise"], e.header["total_paise"]
        days = abs(
            (
                date.fromisoformat(inv.header["invoice_date"])
                - date.fromisoformat(e.header["invoice_date"])
            ).days
        )
        a, b = _lines_key(inv), _lines_key(e)
        if abs(t1 - t2) * 100 <= t2 and days <= 30 and len(a & b) / len(a | b) >= 0.8:
            return True
    return False


def _arithmetic_off(inv) -> bool:
    h = inv.header
    for ln in inv.lines:
        if (
            abs((ln["qty_milli"] * ln["unit_price_paise"] + 500) // 1000 - ln["taxable_paise"])
            > 100
        ):
            return True
        if abs((ln["taxable_paise"] * ln["gst_rate_bp"] + 5000) // 10000 - ln["tax_paise"]) > 100:
            return True
        if abs(ln["cgst_paise"] - ln["sgst_paise"]) > 100 and ln["igst_paise"] == 0:
            return True
    if abs(sum(x["taxable_paise"] for x in inv.lines) - h["taxable_paise"]) > 100:
        return True
    taxes = h["cgst_paise"] + h["sgst_paise"] + h["igst_paise"]
    return abs(h["taxable_paise"] + taxes - h["total_paise"]) > 100


def expected_exceptions(plan: CasePlan) -> dict[str, dict]:
    """doc_file -> {"exceptions": sorted [(code, subject)], "route": str}."""
    po, vendor = plan.po, plan.po.vendor
    po_lines = {x["line_no"]: x for x in po.lines}
    accepted = {
        n: sum(
            gl["qty_received_milli"] - gl["qty_rejected_milli"]
            for g in plan.grns
            for gl in g.lines
            if gl["po_line_no"] == n
        )
        for n in po_lines
    }
    billed = dict.fromkeys(po_lines, 0)
    result: dict[str, dict] = {}
    earlier: list = []
    for inv in sorted(plan.invoices, key=lambda i: (i.header["invoice_date"], i.doc_file)):
        h = inv.header
        found: set[tuple[str, str]] = set()
        if not check_gstin(h["supplier_gstin"])[0]:
            found.add(("GSTIN_INVALID", "field:supplier_gstin"))
        elif h["supplier_gstin"] != vendor["gstin"]:
            found.add(("VENDOR_MISMATCH", "invoice"))
        has_po = h["po_number"] == po.po_number
        if not has_po:
            found.add(("NO_PO", "invoice"))
        if h["bank_account"] != vendor["bank_account"]:
            found.add(("BANK_CHANGED", "invoice"))
        if _arithmetic_off(inv):
            found.add(("TAX_MATH_ERROR", "invoice"))
        tax = sum(x["tax_paise"] for x in inv.lines)
        same_state = h["supplier_gstin"][:2] == h["place_of_supply"]
        split_tax = h["cgst_paise"] + h["sgst_paise"]
        if tax > 0 and (
            (same_state and (h["igst_paise"] > 0 or split_tax == 0))
            or (not same_state and split_tax > 0)
        ):
            found.add(("TAX_TYPE_MISMATCH", "invoice"))
        dup = _is_duplicate(inv, earlier)
        if dup:
            found.add(("DUPLICATE_INVOICE", "invoice"))
        for ln in inv.lines:
            subject = f"line:{ln['line_no']}"
            n = ln["po_line_no"] if has_po else None
            pl = po_lines.get(n) if n is not None else None
            rate_bad = ln["gst_rate_bp"] not in VALID_RATES_BP
            if pl is not None and ln["gst_rate_bp"] != pl["gst_rate_bp"]:
                rate_bad = True
            if rate_bad:
                found.add(("GST_RATE_INVALID", subject))
            if not has_po:
                continue
            if pl is None:
                found.add(("UNMATCHED_LINE", subject))
                continue
            qty, price = ln["qty_milli"], ln["unit_price_paise"]
            if ln["uom"] != pl["uom"]:  # invoice in pieces, PO in boxes
                pack = pl["pack_size_milli"] // 1000
                assert qty % pack == 0, "box conversion must be exact"
                qty //= pack
                price *= pack
            if abs(price - pl["unit_price_paise"]) * 100 > 2 * pl["unit_price_paise"]:
                found.add(("PRICE_VARIANCE", subject))
            if dup:
                billed[n] += qty
                continue
            if accepted[n] == 0:
                found.add(("NO_RECEIPT", subject))
            elif billed[n] + qty > accepted[n]:
                found.add(("QTY_OVER_RECEIVED", subject))
            elif billed[n] + qty > pl["qty_milli"]:
                found.add(("QTY_OVER_ORDERED", subject))
            billed[n] += qty
        earlier.append(inv)
        codes = {c for c, _ in found}
        route = "ready" if not codes else "on_hold" if codes == {"NO_RECEIPT"} else "exception"
        result[inv.doc_file] = {"exceptions": sorted(found), "route": route}
    return result
