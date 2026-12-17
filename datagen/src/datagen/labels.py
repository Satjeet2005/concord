"""Ground-truth labels, shaped like the PRD example.

Values are normalised: integer paise and ISO dates.
"""

import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from .plan import CasePlan


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class LabelLine(_Strict):
    lineNo: int
    sku: str | None
    hsn: str
    description: str
    uom: str
    qtyMilli: int
    unitPricePaise: int
    taxablePaise: int
    gstRateBp: int
    taxPaise: int
    poLineNo: int


class ExpectedException(_Strict):
    code: str
    subject: str


class LabelInvoice(_Strict):
    docFile: str
    fields: dict[str, str | int | None]
    lines: list[LabelLine]
    expectedExceptions: list[ExpectedException]
    expectedRoute: Literal["ready", "exception", "on_hold"]


class Label(_Strict):
    caseId: str
    split: Literal["dev", "test"]
    layout: str
    seed: int
    poNumber: str
    vendorId: str
    injections: list[dict[str, Any]]
    invoices: list[LabelInvoice]


def build_label(plan: CasePlan) -> dict[str, Any]:
    invoices = []
    for inv in plan.invoices:
        lines = [
            {
                "lineNo": ln["line_no"],
                "sku": ln["sku"],
                "hsn": ln["hsn"],
                "description": ln["description"],
                "uom": ln["uom"],
                "qtyMilli": ln["qty_milli"],
                "unitPricePaise": ln["unit_price_paise"],
                "taxablePaise": ln["taxable_paise"],
                "gstRateBp": ln["gst_rate_bp"],
                "taxPaise": ln["tax_paise"],
                "poLineNo": ln["po_line_no"],
            }
            for ln in inv.lines
        ]
        invoices.append(
            {
                "docFile": inv.doc_file,
                "fields": dict(inv.header),
                "lines": lines,
                "expectedExceptions": [],
                "expectedRoute": "ready",
            }
        )
    label = {
        "caseId": plan.case_id,
        "split": plan.split,
        "layout": plan.layout,
        "seed": plan.seed,
        "poNumber": plan.po.po_number,
        "vendorId": plan.po.vendor["id"],
        "injections": [],
        "invoices": invoices,
    }
    return Label.model_validate(label).model_dump()


def label_text(plan: CasePlan) -> str:
    return json.dumps(build_label(plan), indent=2) + "\n"
