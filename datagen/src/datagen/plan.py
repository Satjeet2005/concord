"""Plans the 200 cases: one PO, one or two GRNs and one or two invoices each, all clean.

Plans hold only data (no PDFs, no labels). `inject.py` applies injections to a plan before
rendering. Everything is deterministic from the seed.
"""

import hashlib
import random
from dataclasses import asdict, dataclass, field
from datetime import date, timedelta
from typing import Any

from .gstin import STATE_CODES, make_gstin
from .ids import det_id
from .money import line_tax, line_taxable

LAYOUTS = ["classic", "minimal", "tally", "two_page", "landscape_hsn"]
DATE_STYLES = ["dmy_slash", "dmy_mon", "iso"]
MARKS = ["₹", "Rs.", "INR"]
N_CASES = 200
N_TEST = 80

_BUYER_PAN = "AAFCV9134M"
BUYER: dict[str, Any] = {
    "name": "Meridian Works Private Limited",
    "pan": _BUYER_PAN,
    "gstins": {"29": make_gstin("29", _BUYER_PAN), "27": make_gstin("27", _BUYER_PAN)},
    "ship_to": {
        "29": "Plot 14, Peenya Industrial Area, Bengaluru, Karnataka 560058",
        "27": "Unit 6, Andheri Industrial Estate, Mumbai, Maharashtra 400093",
    },
}


@dataclass
class PoPlan:
    po_id: str
    po_number: str
    date: str
    vendor: dict[str, Any]
    ship_state: str
    lines: list[dict[str, Any]]


@dataclass
class GrnPlan:
    grn_id: str
    grn_number: str
    received_date: str
    lines: list[dict[str, Any]]


@dataclass
class InvoicePlan:
    doc_file: str
    header: dict[str, Any]
    lines: list[dict[str, Any]]
    # Set by injections (T-06). `expected` is the ground truth: [{"code", "subject"}].
    expected: list[dict[str, str]] = field(default_factory=list)
    hidden_text: str | None = None
    address: str | None = None  # printed supplier address when it differs from the vendor's


@dataclass
class CasePlan:
    case_id: str
    split: str
    layout: str
    seed: int
    style: dict[str, Any]
    po: PoPlan
    grns: list[GrnPlan]
    invoices: list[InvoicePlan]
    partial_delivery: bool = False
    extras: dict[str, Any] = field(default_factory=dict)
    injections: list[dict[str, Any]] = field(default_factory=list)  # [{"type", "params"}]

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def contract_price_paise(seed: int, vendor_id: str, sku: str, base_paise: int) -> int:
    """The vendor's contract price for a SKU: 92% to 108% of list, in whole rupees.

    Stable per vendor and SKU.
    """
    h = int.from_bytes(hashlib.sha256(f"{seed}|{vendor_id}|{sku}".encode()).digest()[:4], "big")
    pct = 92 + h % 17
    return max(100, (base_paise * pct // 100) // 100 * 100)


def _vendor_style(seed: int, vendor: dict[str, Any], index: int) -> dict[str, Any]:
    """A vendor always uses the same layout, number format and currency mark."""
    r = random.Random(f"{seed}:style:{vendor['id']}")
    return {
        "layout": LAYOUTS[index % len(LAYOUTS)],
        "date": r.choice(DATE_STYLES),
        "grouping": r.choice(["indian", "plain"]),
        "decimals": r.choice([True, True, False]),
        "mark": r.choice(MARKS),
        "qty_decimals": r.choice([False, True]),
        "pos_style": r.choice(["code_name", "name", "abbr"]),
        "number_pattern": index % 6,
        "number_start": r.randint(1, 400),
        "prefix": "".join(c for c in vendor["name"] if c.isalpha())[:3].upper(),
    }


def _invoice_number(style: dict[str, Any], n: int) -> str:
    p = style["number_pattern"]
    if p == 0:
        return f"INV/26-27/{n:04d}"
    if p == 1:
        return f"{style['prefix']}-{n}"
    if p == 2:
        return f"{n:05d}/2026"
    if p == 3:
        return f"INV{n}"
    if p == 4:
        return f"TI/{n:03d}/26-27"
    return f"{style['prefix']}/{n:04d}"


def _qty_milli(r: random.Random, uom: str, price_paise: int) -> int:
    if uom in ("KG", "L"):
        return r.randint(10, 400) * 500
    rupees = price_paise // 100
    hi = 10 if rupees >= 50000 else 25 if rupees >= 10000 else 60
    return r.randint(1, hi) * 1000


def _iso(d: date) -> str:
    return d.isoformat()


def _unit(uom: str) -> int:
    return 500 if uom in ("KG", "L") else 1000


# Added to the case index in PO and GRN numbers (`datagen --number-offset`), so a second dataset can
# share a database with the first: those numbers are unique there.
NUMBER_OFFSET = 0


def split_of(seed: int, i: int) -> str:
    test_ids = set(random.Random(f"{seed}:split").sample(range(1, N_CASES + 1), N_TEST))
    return "test" if i in test_ids else "dev"


def plan_all(
    seed: int, vendors: list[dict[str, Any]], catalogue: list[dict[str, Any]]
) -> list[CasePlan]:
    """All 200 cases, clean."""
    return [plan_case(seed, i, vendors, catalogue) for i in range(1, N_CASES + 1)]


def plan_case(
    seed: int,
    i: int,
    vendors: list[dict[str, Any]],
    catalogue: list[dict[str, Any]],
    *,
    unit_mismatch: bool = False,
) -> CasePlan:
    """One case. With `unit_mismatch`, the first pack-sized PO line is ordered in BOX."""
    return _plan_case(seed, i, split_of(seed, i) == "test", vendors, catalogue, unit_mismatch)


def _plan_case(
    seed: int,
    i: int,
    is_test: bool,
    vendors: list[dict[str, Any]],
    catalogue: list[dict[str, Any]],
    unit_mismatch: bool,
) -> CasePlan:
    r = random.Random(f"{seed}:case:{i}")
    case_id = f"c_{i:04d}"
    v_index = r.randrange(len(vendors))
    vendor = vendors[v_index]
    style = _vendor_style(seed, vendor, v_index)
    if vendor["state_code"] in BUYER["gstins"] and r.random() < 0.5:
        ship_state = vendor["state_code"]  # intra-state supply
    else:
        ship_state = r.choice(sorted(BUYER["gstins"]))

    # --- purchase order
    po_date = date(2026, 8, 1) + timedelta(days=r.randrange(61))
    po_id = det_id("po", seed, case_id)
    chosen = r.sample(catalogue, r.randint(1, 8))
    lines = []
    for n, sku in enumerate(chosen, start=1):
        price = contract_price_paise(seed, vendor["id"], sku["sku"], sku["unit_price_paise"])
        lines.append(
            {
                "id": det_id("pol", po_id, n),
                "line_no": n,
                "sku": sku["sku"],
                "hsn": sku["hsn"],
                "description": sku["description"],
                "synonyms": sku["synonyms"],
                "uom": sku["uom"],
                "pack_size_milli": sku["pack_size"] * 1000 if sku["pack_size"] else None,
                "qty_milli": _qty_milli(r, sku["uom"], price),
                "unit_price_paise": price,
                "gst_rate_bp": sku["gst_rate_bp"],
            }
        )
    um_line_no: int | None = None
    if unit_mismatch:
        um_line_no = _to_boxes(lines)
    po = PoPlan(
        po_id, f"PO/26-27/{i + NUMBER_OFFSET:04d}", _iso(po_date), vendor, ship_state, lines
    )

    # --- goods receipts
    partial = r.random() < 0.30
    n_grns = (2 if r.random() < 0.4 else 1) if partial else (2 if r.random() < 0.15 else 1)
    received: list[dict[int, int]] = [{} for _ in range(n_grns)]
    rejected: list[dict[int, int]] = [{} for _ in range(n_grns)]
    for ln in lines:
        unit = _unit(ln["uom"])
        ordered = ln["qty_milli"]
        total = ordered
        if partial:
            units = ordered // unit
            keep = max(1, units * r.randint(40, 80) // 100) if units > 1 else units
            total = keep * unit
        if n_grns == 2 and total >= 2 * unit:
            first = (total // unit // 2) * unit
            parts = [first, total - first]
        else:
            parts = [total] + [0] * (n_grns - 1)
        for k, qty in enumerate(parts):
            received[k][ln["line_no"]] = qty
            rej = 0
            if qty >= 2 * unit and r.random() < 0.08:
                rej = max(unit, (qty * r.randint(5, 20) // 100) // unit * unit)
                rej = min(rej, qty - unit)
            rejected[k][ln["line_no"]] = rej
    grns: list[GrnPlan] = []
    gdate = po_date + timedelta(days=r.randint(3, 15))
    for k in range(n_grns):
        if k:
            gdate += timedelta(days=r.randint(2, 10))
        grn_id = det_id("grn", seed, case_id, k + 1)
        glines = [
            {
                "id": det_id("grnl", grn_id, ln["line_no"]),
                "po_line_no": ln["line_no"],
                "po_line_id": ln["id"],
                "qty_received_milli": received[k][ln["line_no"]],
                "qty_rejected_milli": rejected[k][ln["line_no"]],
            }
            for ln in lines
            if received[k][ln["line_no"]] > 0
        ]
        grns.append(GrnPlan(grn_id, f"GRN-{i + NUMBER_OFFSET:04d}-{k + 1}", _iso(gdate), glines))
    last_grn = gdate

    accepted = {
        ln["line_no"]: sum(
            g_l["qty_received_milli"] - g_l["qty_rejected_milli"]
            for g in grns
            for g_l in g.lines
            if g_l["po_line_no"] == ln["line_no"]
        )
        for ln in lines
    }
    # Partial delivery means less was received than ordered; rejected goods do not count.
    partial_delivery = any(
        sum(received[k][ln["line_no"]] for k in range(n_grns)) < ln["qty_milli"] for ln in lines
    )

    # --- invoices: bill what was accepted, in one or two invoices
    bills: list[dict[int, int]] = [dict(accepted)]
    if r.random() < 0.25:
        b1: dict[int, int] = {}
        b2: dict[int, int] = {}
        for ln in lines:
            unit = _unit(ln["uom"])
            qty = accepted[ln["line_no"]]
            first = max(1, qty // unit // 3) * unit if qty >= 2 * unit else 0
            if first:
                b1[ln["line_no"]] = first
            if qty - first:
                b2[ln["line_no"]] = qty - first
        # Two clean invoices must not look like a duplicate pair (totals within 1%, lines alike).
        if b1 and b2 and not _similar_totals(po, b1, b2):
            bills = [b1, b2]
    inv_date = last_grn + timedelta(days=r.randint(1, 7))
    invoices: list[InvoicePlan] = []
    for k, bill in enumerate(bills):
        if k:
            inv_date += timedelta(days=r.randint(3, 12))
        number = style["number_start"] + 3 * i + k  # unique per vendor, independent of other cases
        invoices.append(
            _build_invoice(r, k + 1, vendor, style, po, bill, _iso(inv_date), ship_state, number)
        )

    return CasePlan(
        case_id=case_id,
        split="test" if is_test else "dev",
        layout=style["layout"],
        seed=seed,
        style=style,
        po=po,
        grns=grns,
        invoices=invoices,
        partial_delivery=partial_delivery,
        extras={"um_line_no": um_line_no} if um_line_no else {},
    )


def _to_boxes(lines: list[dict[str, Any]]) -> int | None:
    """Order the first pack-sized line in boxes; the invoice will bill it in pieces.

    Box price = piece price x pack, so box and piece maths agree to the paisa.
    Returns the PO line number, or None when no line has a pack size.
    """
    for ln in lines:
        pack = (ln["pack_size_milli"] or 0) // 1000
        if pack >= 2 and ln["uom"] == "PCS":
            boxes = max(1, ln["qty_milli"] // 1000 // pack)
            ln["piece_price_paise"] = ln["unit_price_paise"]
            ln["qty_milli"] = boxes * 1000
            ln["unit_price_paise"] = ln["piece_price_paise"] * pack
            ln["uom"] = "BOX"
            return int(ln["line_no"])
    return None


def _similar_totals(po: PoPlan, b1: dict[int, int], b2: dict[int, int]) -> bool:
    def total(b: dict[int, int]) -> int:
        return sum(
            line_taxable(q, ln["unit_price_paise"])
            for ln in po.lines
            if (q := b.get(ln["line_no"], 0)) > 0
        )

    t1, t2 = total(b1), total(b2)
    return abs(t1 - t2) * 100 <= 2 * max(t1, t2)


def _build_invoice(
    r: random.Random,
    k: int,
    vendor: dict[str, Any],
    style: dict[str, Any],
    po: PoPlan,
    bill: dict[int, int],
    inv_date: str,
    ship_state: str,
    number: int,
) -> InvoicePlan:
    intra = vendor["state_code"] == ship_state
    lines: list[dict[str, Any]] = []
    for ln in po.lines:
        qty = bill.get(ln["line_no"], 0)
        if qty <= 0:
            continue
        # A box-ordered line is invoiced in pieces at the piece price (unit_mismatch).
        pack = (ln["pack_size_milli"] or 0) // 1000
        piece = "piece_price_paise" in ln
        inv_qty = qty * pack if piece else qty
        inv_price = ln["piece_price_paise"] if piece else ln["unit_price_paise"]
        taxable = line_taxable(inv_qty, inv_price)
        tax = line_tax(taxable, ln["gst_rate_bp"])
        same_hsn = [x for x in po.lines if x["hsn"][:4] == ln["hsn"][:4]]
        print_sku = not (len(same_hsn) == 1 and r.random() < 0.15)
        text = ln["description"] if r.random() < 0.3 else r.choice(ln["synonyms"])
        lines.append(
            {
                "line_no": len(lines) + 1,
                "po_line_no": ln["line_no"],
                "sku": ln["sku"] if print_sku else None,
                "hsn": ln["hsn"],
                "description": text,
                "uom": "PCS" if piece else ln["uom"],
                "qty_milli": inv_qty,
                "unit_price_paise": inv_price,
                "taxable_paise": taxable,
                "gst_rate_bp": ln["gst_rate_bp"],
                "tax_paise": tax,
                "cgst_paise": tax // 2 if intra else 0,
                "sgst_paise": tax - tax // 2 if intra else 0,
                "igst_paise": 0 if intra else tax,
            }
        )
    taxable_total = sum(x["taxable_paise"] for x in lines)
    cgst = sum(x["cgst_paise"] for x in lines)
    sgst = sum(x["sgst_paise"] for x in lines)
    igst = sum(x["igst_paise"] for x in lines)
    header = {
        "invoice_number": _invoice_number(style, number),
        "invoice_date": inv_date,
        "po_number": po.po_number,
        "supplier_name": vendor["name"],
        "supplier_gstin": vendor["gstin"],
        "buyer_gstin": BUYER["gstins"][ship_state],
        "place_of_supply": ship_state,
        "bank_account": vendor["bank_account"],
        "ifsc": vendor["bank_ifsc"],
        "taxable_paise": taxable_total,
        "cgst_paise": cgst,
        "sgst_paise": sgst,
        "igst_paise": igst,
        "total_paise": taxable_total + cgst + sgst + igst,
    }
    assert header["place_of_supply"] in STATE_CODES
    return InvoicePlan(f"invoice_{k}.pdf", header, lines)
