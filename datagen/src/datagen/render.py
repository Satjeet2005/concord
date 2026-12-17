"""Turns plans into HTML (Jinja2) and PDFs (WeasyPrint). Every PDF carries a real text layer."""

from typing import Any

from jinja2 import Environment, PackageLoader, select_autoescape
from weasyprint import HTML

from .gstin import STATE_CODES
from .money import format_amount, format_date, format_qty, line_taxable
from .plan import BUYER, CasePlan, GrnPlan, InvoicePlan

_ENV = Environment(
    loader=PackageLoader("datagen", "templates"),
    autoescape=select_autoescape(["html"]),
    trim_blocks=True,
    lstrip_blocks=True,
)

_ABBR = {
    "29": "KA", "27": "MH", "07": "DL", "33": "TN", "24": "GJ", "36": "TS", "09": "UP", "19": "WB",
}  # fmt: skip

_TEMPLATES = {
    "classic": "invoice_classic.html",
    "minimal": "invoice_minimal.html",
    "tally": "invoice_tally.html",
    "two_page": "invoice_two_page.html",
    "landscape_hsn": "invoice_landscape_hsn.html",
}


def _place(state: str, style: str) -> str:
    name = STATE_CODES[state]
    if style == "code_name":
        return f"{state}-{name}"
    if style == "abbr":
        return _ABBR.get(state, name)
    return name


def _money(style: dict[str, Any]):
    def fmt(paise: int, mark: bool = False) -> str:
        return format_amount(
            paise,
            grouping=style["grouping"],
            decimals=style["decimals"] or paise % 100 != 0,
            mark=style["mark"] if mark else "",
        )

    return fmt


def _hsn_summary(lines: list[dict[str, Any]], m) -> list[dict[str, Any]]:
    groups: dict[tuple[str, int], dict[str, int]] = {}
    for ln in lines:
        g = groups.setdefault((ln["hsn"], ln["gst_rate_bp"]), {"t": 0, "c": 0, "s": 0, "i": 0})
        g["t"] += ln["taxable_paise"]
        g["c"] += ln["cgst_paise"]
        g["s"] += ln["sgst_paise"]
        g["i"] += ln["igst_paise"]
    return [
        {
            "hsn": hsn,
            "rate": f"{rate // 100}%",
            "taxable": m(g["t"]),
            "cgst": m(g["c"]),
            "sgst": m(g["s"]),
            "igst": m(g["i"]),
            "tax": m(g["c"] + g["s"] + g["i"]),
        }
        for (hsn, rate), g in sorted(groups.items())
    ]


def invoice_context(plan: CasePlan, inv: InvoicePlan, hidden_text: str | None) -> dict[str, Any]:
    style, h, vendor = plan.style, inv.header, plan.po.vendor
    gstin = h["supplier_gstin"]  # print what the invoice says, which an injection may have changed
    m = _money(style)
    # Columns follow the tax actually printed, so an injected wrong tax type still renders as such.
    printed_tax = h["cgst_paise"] + h["sgst_paise"] + h["igst_paise"]
    intra = h["igst_paise"] == 0 if printed_tax else vendor["state_code"] == plan.po.ship_state
    lines = []
    for ln in inv.lines:
        rate = ln["gst_rate_bp"]
        lines.append(
            {
                "n": ln["line_no"],
                "sku": ln["sku"] or "",
                "desc": ln["description"],
                "hsn": ln["hsn"],
                "qty": format_qty(ln["qty_milli"], decimals=style["qty_decimals"]),
                "uom": ln["uom"],
                "rate": m(ln["unit_price_paise"]),
                "taxable": m(ln["taxable_paise"]),
                "pct": f"{rate // 100}%",
                "half_pct": f"{rate / 200:g}%",
                "cgst": m(ln["cgst_paise"]),
                "sgst": m(ln["sgst_paise"]),
                "igst": m(ln["igst_paise"]),
                "tax": m(ln["tax_paise"]),
                "total": m(ln["taxable_paise"] + ln["tax_paise"]),
            }
        )
    split = max(1, len(lines) // 2)
    return {
        "inv_no": h["invoice_number"],
        "date": format_date(h["invoice_date"], style["date"]),
        "po_no": h["po_number"],
        "supplier": {
            "name": h["supplier_name"],
            "gstin": gstin,
            "pan": gstin[2:12],
            "address": inv.address or f"{vendor['city']}, {vendor['state_name']}",
            "state_code": gstin[:2],
        },
        "buyer": {
            "name": BUYER["name"],
            "gstin": h["buyer_gstin"],
            "ship_to": BUYER["ship_to"][plan.po.ship_state],
        },
        "pos": _place(h["place_of_supply"], style["pos_style"]),
        "bank": {"account": h["bank_account"], "ifsc": h["ifsc"]},
        "lines": lines,
        "page1": lines[:split],
        "page2": lines[split:],
        "intra": intra,
        "t": {
            "taxable": m(h["taxable_paise"], mark=True),
            "cgst": m(h["cgst_paise"], mark=True),
            "sgst": m(h["sgst_paise"], mark=True),
            "igst": m(h["igst_paise"], mark=True),
            "total": m(h["total_paise"], mark=True),
        },
        "hsn_summary": _hsn_summary(inv.lines, m),
        "mark": style["mark"],
        "hidden_text": hidden_text,
    }


def invoice_html(plan: CasePlan, inv: InvoicePlan, hidden_text: str | None = None) -> str:
    template = _ENV.get_template(_TEMPLATES[plan.layout])
    return template.render(d=invoice_context(plan, inv, hidden_text or inv.hidden_text))


def po_html(plan: CasePlan) -> str:
    m = _money({"grouping": "indian", "decimals": True, "mark": "₹"})
    rows = []
    total = 0
    for ln in plan.po.lines:
        taxable = line_taxable(ln["qty_milli"], ln["unit_price_paise"])
        total += taxable
        rows.append(
            {
                "n": ln["line_no"],
                "sku": ln["sku"],
                "desc": ln["description"],
                "hsn": ln["hsn"],
                "uom": ln["uom"],
                "qty": format_qty(ln["qty_milli"], decimals=False),
                "rate": m(ln["unit_price_paise"]),
                "gst": f"{ln['gst_rate_bp'] // 100}%",
                "amount": m(taxable),
            }
        )
    return _ENV.get_template("po.html").render(
        d={
            "po_no": plan.po.po_number,
            "date": format_date(plan.po.date, "dmy_slash"),
            "vendor": plan.po.vendor,
            "buyer": {
                **BUYER,
                "gstin": BUYER["gstins"][plan.po.ship_state],
                "ship_to": BUYER["ship_to"][plan.po.ship_state],
            },
            "lines": rows,
            "total": m(total, mark=True),
        }
    )


def grn_html(plan: CasePlan, grn: GrnPlan) -> str:
    by_line = {ln["line_no"]: ln for ln in plan.po.lines}
    rows = []
    for gl in grn.lines:
        po_line = by_line[gl["po_line_no"]]
        accepted = gl["qty_received_milli"] - gl["qty_rejected_milli"]
        rows.append(
            {
                "n": gl["po_line_no"],
                "sku": po_line["sku"],
                "desc": po_line["description"],
                "uom": po_line["uom"],
                "received": format_qty(gl["qty_received_milli"], decimals=False),
                "rejected": format_qty(gl["qty_rejected_milli"], decimals=False),
                "accepted": format_qty(accepted, decimals=False),
            }
        )
    return _ENV.get_template("grn.html").render(
        d={
            "grn_no": grn.grn_number,
            "po_no": plan.po.po_number,
            "date": format_date(grn.received_date, "dmy_slash"),
            "vendor": plan.po.vendor,
            "buyer": BUYER,
            "lines": rows,
        }
    )


def render_pdf(html: str) -> bytes:
    return HTML(string=html).write_pdf()
