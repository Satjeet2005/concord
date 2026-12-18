"""Every dev case as the TypeScript evaluator sees it, with every labelled exception.

Used by the packages/core tests. They cannot run the generator, so they read this copy; a Python
test fails if the committed file is stale. Dev split only: the test split is never used to build
or tune rules.

    uv run python -m datagen.evaluate_fixture --write
"""

import argparse
import json
from pathlib import Path
from typing import Any

from .catalogue import generate_catalogue
from .inject import build_dataset, route_of
from .vendors import generate_vendors

SEED = 42
NOT_RULE_CODES = {"FIELD_UNVERIFIED", "AGENT_UNVERIFIED"}
FIXTURE = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "core"
    / "test"
    / "fixtures"
    / "evaluate-dev.json"
)


def _invoice_line(x: dict[str, Any]) -> dict[str, Any]:
    return {
        "lineNo": x["line_no"],
        "sku": x["sku"] or None,
        "hsn": x["hsn"] or None,
        "description": x["description"],
        "uom": x["uom"] or None,
        "qtyMilli": x["qty_milli"],
        "unitPricePaise": x["unit_price_paise"],
        "taxablePaise": x["taxable_paise"],
        "gstRateBp": x["gst_rate_bp"],
        "taxPaise": x["tax_paise"],
        "cgstPaise": x["cgst_paise"],
        "sgstPaise": x["sgst_paise"],
        "igstPaise": x["igst_paise"],
    }


def fixture_data() -> dict[str, Any]:
    vendors = generate_vendors(SEED)
    plans = [p for p in build_dataset(SEED, vendors, generate_catalogue(SEED)) if p.split == "dev"]
    cases: list[dict[str, Any]] = []
    for p in plans:
        accepted: dict[int, int] = {}
        for g in p.grns:
            for gl in g.lines:
                n = gl["po_line_no"]
                accepted[n] = (
                    accepted.get(n, 0) + gl["qty_received_milli"] - gl["qty_rejected_milli"]
                )
        invoices = []
        for inv in p.invoices:
            h = inv.header
            invoices.append(
                {
                    "id": inv.doc_file,
                    "invoiceNumberRaw": h["invoice_number"],
                    "poNumber": h["po_number"] or None,
                    "hasPo": h["po_number"] == p.po.po_number,
                    "bankHash": h["bank_account"] or None,
                    "ratesPrinted": p.layout != "tally",
                    "invoice": {
                        "invoiceDate": h["invoice_date"],
                        "supplierGstin": h["supplier_gstin"],
                        "buyerGstin": h["buyer_gstin"],
                        "placeOfSupply": h["place_of_supply"],
                        "taxablePaise": h["taxable_paise"],
                        "cgstPaise": h["cgst_paise"],
                        "sgstPaise": h["sgst_paise"],
                        "igstPaise": h["igst_paise"],
                        "totalPaise": h["total_paise"],
                        "lines": [_invoice_line(x) for x in inv.lines],
                    },
                    "expectedRoute": route_of(inv.expected),
                    "expected": sorted(
                        [e["code"], e["subject"]]
                        for e in inv.expected
                        if e["code"] not in NOT_RULE_CODES
                    ),
                }
            )
        cases.append(
            {
                "caseId": p.case_id,
                "injections": [i["type"] for i in p.injections],
                "po": {
                    "poNumber": p.po.po_number,
                    "vendorGstin": p.po.vendor["gstin"],
                    "lines": [
                        {
                            "lineNo": x["line_no"],
                            "sku": x["sku"] or None,
                            "hsn": x["hsn"] or None,
                            "description": x["description"],
                            "uom": x["uom"],
                            "packSizeMilli": x["pack_size_milli"],
                            "qtyMilli": x["qty_milli"],
                            "unitPricePaise": x["unit_price_paise"],
                            "gstRateBp": x["gst_rate_bp"],
                        }
                        for x in p.po.lines
                    ],
                    "acceptedByLine": {str(k): v for k, v in sorted(accepted.items())},
                },
                "invoices": invoices,
            }
        )
    return {
        "vendors": {v["gstin"]: {"bankHash": v["bank_account"]} for v in vendors},
        "cases": cases,
    }


def expected_text() -> str:
    return json.dumps(fixture_data(), sort_keys=True, separators=(",", ":")) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description="Write the evaluator fixture")
    parser.add_argument("--write", action="store_true")
    if not parser.parse_args().write:
        parser.error("pass --write")
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(expected_text())
    print(f"wrote {FIXTURE}")


if __name__ == "__main__":
    main()
