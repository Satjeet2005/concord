"""Every dev invoice as the TypeScript rules see it, plus its labelled GST codes.

Used by the packages/core tests.

The TypeScript tests cannot run the generator, so they read this copy. A Python test fails if the
committed file is stale. Dev split only: the test split is never used to build or tune rules.

    uv run python -m datagen.rules_fixture --write
"""

import argparse
import json
from pathlib import Path
from typing import Any

from .catalogue import generate_catalogue
from .inject import build_dataset
from .vendors import generate_vendors

SEED = 42
GST_CODES = {"GSTIN_INVALID", "TAX_TYPE_MISMATCH", "GST_RATE_INVALID", "TAX_MATH_ERROR"}
FIXTURE = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "core"
    / "test"
    / "fixtures"
    / "gst-rules-dev.json"
)


def _line(ln: dict[str, Any]) -> dict[str, int]:
    return {
        "lineNo": ln["line_no"],
        "qtyMilli": ln["qty_milli"],
        "unitPricePaise": ln["unit_price_paise"],
        "taxablePaise": ln["taxable_paise"],
        "gstRateBp": ln["gst_rate_bp"],
        "taxPaise": ln["tax_paise"],
        "cgstPaise": ln["cgst_paise"],
        "sgstPaise": ln["sgst_paise"],
        "igstPaise": ln["igst_paise"],
    }


def fixture_data() -> list[dict[str, Any]]:
    vendors = generate_vendors(SEED)
    plans = [p for p in build_dataset(SEED, vendors, generate_catalogue(SEED)) if p.split == "dev"]
    rows: list[dict[str, Any]] = []
    for p in plans:
        po_rates = {x["line_no"]: x["gst_rate_bp"] for x in p.po.lines}
        for inv in p.invoices:
            h = inv.header
            has_po = h["po_number"] == p.po.po_number
            rates = {
                ln["line_no"]: po_rates[ln["po_line_no"]]
                for ln in inv.lines
                if has_po and ln["po_line_no"] in po_rates
            }
            rows.append(
                {
                    "caseId": p.case_id,
                    "docFile": inv.doc_file,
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
                        "lines": [_line(ln) for ln in inv.lines],
                    },
                    "poRatesBp": rates if has_po else None,
                    "expected": sorted(
                        [e["code"], e["subject"]] for e in inv.expected if e["code"] in GST_CODES
                    ),
                }
            )
    return rows


def expected_text() -> str:
    return json.dumps(fixture_data(), sort_keys=True, separators=(",", ":")) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description="Write the GST rules fixture")
    parser.add_argument("--write", action="store_true")
    if not parser.parse_args().write:
        parser.error("pass --write")
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(expected_text())
    print(f"wrote {FIXTURE}")


if __name__ == "__main__":
    main()
