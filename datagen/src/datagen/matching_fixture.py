"""Every dev invoice's lines and its PO's lines, with the labelled PO line for each invoice line.

The TypeScript matching tests read this copy (they cannot run the generator). A Python test
fails if the committed file is stale. Dev split only: the test split is never used to build or
tune matching.

    uv run python -m datagen.matching_fixture --write
"""

import argparse
import json
from pathlib import Path
from typing import Any

from .catalogue import generate_catalogue
from .inject import build_dataset
from .vendors import generate_vendors

SEED = 42
FIXTURE = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "core"
    / "test"
    / "fixtures"
    / "matching-dev.json"
)


def _po_line(x: dict[str, Any]) -> dict[str, Any]:
    return {
        "lineNo": x["line_no"],
        "sku": x["sku"] or None,
        "hsn": x["hsn"] or None,
        "description": x["description"],
        "uom": x["uom"],
        "packSizeMilli": x["pack_size_milli"],
        "qtyMilli": x["qty_milli"],
        "unitPricePaise": x["unit_price_paise"],
        "openQtyMilli": x["qty_milli"],  # running totals arrive with T-13
    }


def _inv_line(x: dict[str, Any]) -> dict[str, Any]:
    return {
        "lineNo": x["line_no"],
        "sku": x["sku"] or None,
        "hsn": x["hsn"] or None,
        "description": x["description"],
        "uom": x["uom"] or None,
        "qtyMilli": x["qty_milli"],
        "unitPricePaise": x["unit_price_paise"],
    }


def fixture_data() -> list[dict[str, Any]]:
    vendors = generate_vendors(SEED)
    plans = [p for p in build_dataset(SEED, vendors, generate_catalogue(SEED)) if p.split == "dev"]
    rows: list[dict[str, Any]] = []
    for p in plans:
        for inv in p.invoices:
            has_po = inv.header["po_number"] == p.po.po_number
            rows.append(
                {
                    "caseId": p.case_id,
                    "docFile": inv.doc_file,
                    "injections": [i["type"] for i in p.injections],
                    "hasPo": has_po,
                    "poLines": [_po_line(x) for x in p.po.lines],
                    "invoiceLines": [_inv_line(x) for x in inv.lines],
                    "expectedPoLineNos": [x["po_line_no"] if has_po else None for x in inv.lines],
                }
            )
    return rows


def expected_text() -> str:
    return json.dumps(fixture_data(), sort_keys=True, separators=(",", ":")) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description="Write the matching fixture")
    parser.add_argument("--write", action="store_true")
    if not parser.parse_args().write:
        parser.error("pass --write")
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(expected_text())
    print(f"wrote {FIXTURE}")


if __name__ == "__main__":
    main()
