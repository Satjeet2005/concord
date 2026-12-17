"""The "ERP" seed: vendors, purchase orders and GRNs as trusted structured data."""

from typing import Any

from .money import line_tax, line_taxable
from .plan import BUYER, CasePlan


def build_masters(plans: list[CasePlan], vendors: list[dict[str, Any]]) -> dict[str, Any]:
    pos: list[dict[str, Any]] = []
    grns: list[dict[str, Any]] = []
    for p in plans:
        lines = []
        total = 0
        for ln in p.po.lines:
            taxable = line_taxable(ln["qty_milli"], ln["unit_price_paise"])
            total += taxable + line_tax(taxable, ln["gst_rate_bp"])
            lines.append(
                {k: v for k, v in ln.items() if k not in ("synonyms", "piece_price_paise")}
            )
        pos.append(
            {
                "id": p.po.po_id,
                "case_id": p.case_id,
                "po_number": p.po.po_number,
                "vendor_id": p.po.vendor["id"],
                "buyer_gstin": BUYER["gstins"][p.po.ship_state],
                "po_date": p.po.date,
                "total_paise": total,
                "doc_file": f"{p.case_id}/po.pdf",
                "lines": lines,
            }
        )
        for k, g in enumerate(p.grns, start=1):
            grns.append(
                {
                    "id": g.grn_id,
                    "case_id": p.case_id,
                    "grn_number": g.grn_number,
                    "po_id": p.po.po_id,
                    "received_date": g.received_date,
                    "doc_file": f"{p.case_id}/grn_{k}.pdf",
                    "lines": [
                        {
                            "id": gl["id"],
                            "po_line_id": gl["po_line_id"],
                            "qty_received_milli": gl["qty_received_milli"],
                            "qty_rejected_milli": gl["qty_rejected_milli"],
                        }
                        for gl in g.lines
                    ],
                }
            )
    return {"vendors": vendors, "purchase_orders": pos, "grns": grns}
