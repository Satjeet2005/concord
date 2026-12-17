"""The AP policy, as markdown for people and retrieval and as JSON for code.

Both come from the constants below, so they cannot disagree. Values are the PRD defaults.
Every clause is its own `###` heading with a stable id (AP-4.2), so the indexer can split one
clause per chunk, and every JSON rule names the clause it comes from.

All text is synthetic: Meridian Works is a fictional buyer.

    uv run python -m datagen.policy --write   # refresh apps/api/config/policy/
"""

import argparse
import json
from pathlib import Path

from .money import _group_indian

POLICY_VERSION = "2026-12-01"
PRICE_TOLERANCE_PCT = 2
QTY_OVER_RECEIVED_MILLI = 0
TAX_ROUNDING_PAISE = 100
DUPLICATE_WINDOW_DAYS = 30
RECEIPT_HOLD_DAYS = 15
CLERK_MAX_PAISE = 10_000_000  # ₹1,00,000
MANAGER_MAX_PAISE = 100_000_000  # ₹10,00,000
BANK_CHANGE_MIN_ROLE = "manager"
AUTO_APPROVE_BELOW_PAISE = 0

CONFIG_DIR = Path(__file__).resolve().parents[3] / "apps" / "api" / "config" / "policy"


def _rupees(paise: int) -> str:
    return "₹" + _group_indian(str(paise // 100))


def _sections() -> list[tuple[int, str, list[tuple[int, str, str]]]]:
    """(section number, title, [(clause number, title, text)])."""
    clerk, manager = _rupees(CLERK_MAX_PAISE), _rupees(MANAGER_MAX_PAISE)
    rounding = _rupees(TAX_ROUNDING_PAISE)
    return [
        (
            1,
            "Purpose and scope",
            [
                (
                    1,
                    "Purpose",
                    "This policy sets how Meridian Works Private Limited (the buyer) pays supplier "
                    "invoices. An invoice is paid only when it matches a purchase order and a goods "
                    "receipt, and the tax on it checks out. Everything the system cannot settle by "
                    "rule goes to a person. This is a synthetic document for testing.",
                ),
                (
                    2,
                    "Terms",
                    "Three-way match: invoice, purchase order (PO) and goods receipt note (GRN) agree. "
                    "Accepted quantity is the quantity received minus the quantity rejected, summed "
                    "over all GRNs for a PO line. Billed to date is the quantity already matched on "
                    "earlier invoices for the same PO line. All money is in Indian rupees, excluding "
                    "GST unless stated.",
                ),
            ],
        ),
        (
            2,
            "Documents and data",
            [
                (
                    1,
                    "Documents required",
                    "Every payment needs three documents: the PO, a GRN for the goods or services, and "
                    "the supplier's tax invoice. The PO and GRN come from the ERP. Only the invoice is "
                    "read from a PDF.",
                ),
                (
                    2,
                    "Invoice numbers",
                    "Two invoice numbers are the same if they are equal after normalising: uppercase, "
                    "remove slash, hyphen, hash and spaces, and drop leading zeros in each run of "
                    "digits. INV/0042, inv-42 and #INV 42 are one number.",
                ),
                (
                    3,
                    "Fields that cannot be verified",
                    "A critical field (invoice number, date, supplier GSTIN, quantity, price, total) "
                    "that cannot be found in the document, or is read with confidence under 0.80, "
                    "raises `FIELD_UNVERIFIED`. A person checks it against the PDF. A value is never "
                    "guessed.",
                ),
            ],
        ),
        (
            3,
            "Supplier and purchase order",
            [
                (
                    1,
                    "Supplier identity",
                    "The supplier GSTIN on the invoice must be on the vendor master. When the invoice "
                    "names a PO, the supplier must also be the vendor on that PO. Otherwise raise "
                    "`VENDOR_MISMATCH`. An invoice with no PO is still checked against the vendor "
                    "master.",
                ),
                (
                    2,
                    "GSTIN validity",
                    "A GSTIN must have 15 characters in the GST format, a state code from the GST "
                    "state list, and a correct check character. Otherwise raise `GSTIN_INVALID`. This "
                    "applies to the supplier and the buyer GSTIN. An invalid GSTIN also means the "
                    "supplier cannot be matched, so `VENDOR_MISMATCH` is not raised for it.",
                ),
                (
                    3,
                    "Purchase order reference",
                    "Every invoice must quote a PO number that exists in the system. A missing or "
                    "unknown number raises `NO_PO`. The invoice is not matched to any PO line, so "
                    "price, quantity, receipt and unmatched-line checks are skipped. The GST rate, "
                    "arithmetic, GSTIN, bank and supplier checks still run.",
                ),
            ],
        ),
        (
            4,
            "Matching",
            [
                (
                    1,
                    "Matching invoice lines",
                    "Each invoice line must match a line on the PO by item code, description, price "
                    "and quantity. Units are converted first: PCS, NOS and EA are equal; BOX and PKT "
                    "use the pack size on the PO line; KG and G, and L and ML, differ by 1000. A line "
                    "with no PO line to match raises `UNMATCHED_LINE`.",
                ),
                (
                    2,
                    "Price tolerance",
                    f"A matched line's unit price may differ from the PO unit price by at most "
                    f"{PRICE_TOLERANCE_PCT}% either way. More raises `PRICE_VARIANCE`. The PO price "
                    "follows the vendor's contract rate card, so the contract clause that lists the "
                    "price is the one a variance breaks.",
                ),
                (
                    3,
                    "Quantity received",
                    "The quantity billed to date plus this line must not exceed the accepted quantity. "
                    "No excess is allowed: the tolerance is zero units. Anything over raises "
                    "`QTY_OVER_RECEIVED`. A line with nothing received at all raises `NO_RECEIPT` "
                    "instead, and `QTY_OVER_RECEIVED` is not raised for that line.",
                ),
                (
                    4,
                    "Quantity ordered",
                    "The quantity billed to date plus this line must not exceed the quantity ordered "
                    "on the PO line. Anything over raises `QTY_OVER_ORDERED`. It is not raised for a "
                    "line that already has `QTY_OVER_RECEIVED`, but it is raised alongside "
                    "`NO_RECEIPT`.",
                ),
            ],
        ),
        (
            5,
            "Tax",
            [
                (
                    1,
                    "Arithmetic and rounding",
                    f"Each check may be off by at most {rounding} for rounding: quantity times price "
                    "against the line value, the sum of lines against the taxable total, taxable value "
                    "times rate against the tax, CGST against SGST, and taxable value plus taxes "
                    "against the grand total. A larger difference raises `TAX_MATH_ERROR`.",
                ),
                (
                    2,
                    "Tax type",
                    "When the supplier's state (the first two digits of its GSTIN) equals the place of "
                    "supply, the invoice charges CGST and SGST. When the states differ, it charges "
                    "IGST. The wrong type raises `TAX_TYPE_MISMATCH`. An invoice with no tax on it "
                    "cannot have the wrong type.",
                ),
                (
                    3,
                    "GST rates",
                    "A line rate must be one of the rates valid on the invoice date: 0%, 5%, 18% and "
                    "40% for invoices dated 22 September 2025 or later; 0%, 5%, 12%, 18% and 28% "
                    "before that date. When the invoice has a PO, the rate must also equal the rate on "
                    "the PO line. Otherwise raise `GST_RATE_INVALID`.",
                ),
            ],
        ),
        (
            6,
            "Duplicate invoices",
            [
                (
                    1,
                    "Duplicate window",
                    f"An invoice is a duplicate of an earlier one that was not rejected if it has the "
                    "same vendor and the same normalised invoice number. It is also a duplicate if it "
                    f"has the same vendor, a total within 1%, a date within {DUPLICATE_WINDOW_DAYS} "
                    "days, and at least 80% of the same lines. Raise `DUPLICATE_INVOICE`. Quantity "
                    "checks are not raised on a duplicate, because its lines were already billed.",
                ),
            ],
        ),
        (
            7,
            "Approval",
            [
                (
                    1,
                    "Approval matrix",
                    f"A clerk may approve an invoice up to {clerk}. A manager may approve up to "
                    f"{manager}. Above {manager} the CFO approves. The limit applies to the invoice "
                    "total.",
                ),
                (
                    2,
                    "Blocks and reviews",
                    "Block exceptions need a manager or above to resolve or waive: `GSTIN_INVALID`, "
                    "`VENDOR_MISMATCH`, `NO_PO`, `TAX_TYPE_MISMATCH`, `TAX_MATH_ERROR`, "
                    "`QTY_OVER_RECEIVED`, `QTY_OVER_ORDERED`, `DUPLICATE_INVOICE`, `BANK_CHANGED`. "
                    "Review exceptions let a clerk approve with a written reason: `PRICE_VARIANCE`, "
                    "`GST_RATE_INVALID`, `UNMATCHED_LINE`, `NO_RECEIPT`, `FIELD_UNVERIFIED`.",
                ),
                (
                    3,
                    "Holds for missing receipts",
                    "An invoice whose only exception is `NO_RECEIPT` is put on hold, not rejected, for "
                    f"up to {RECEIPT_HOLD_DAYS} days while the goods receipt is entered. It is checked "
                    "again when the receipt arrives.",
                ),
                (
                    4,
                    "Automatic approval",
                    "No invoice is approved automatically. The automatic approval limit is zero, so "
                    "every invoice is approved by a person.",
                ),
            ],
        ),
        (
            8,
            "Bank details",
            [
                (
                    1,
                    "Bank account on file",
                    "Payment goes only to the bank account on the vendor master. The account number on "
                    "the invoice is compared with it by hash.",
                ),
                (
                    2,
                    "Bank account changes",
                    "An invoice whose bank account differs from the vendor master raises "
                    "`BANK_CHANGED`. A manager or above must approve it, after a call-back to a known "
                    "contact at the vendor, using a number from the vendor master and not from the "
                    "invoice.",
                ),
            ],
        ),
    ]


def policy_markdown() -> str:
    lines = ["# Accounts payable policy: Meridian Works Private Limited", ""]
    lines += [f"Version {POLICY_VERSION}. Synthetic document for testing.", ""]
    for n, title, clauses in _sections():
        lines += [f"## {n}. {title}", ""]
        for c, ctitle, text in clauses:
            lines += [f"### AP-{n}.{c} {ctitle}", "", text, ""]
    return "\n".join(lines)


def policy_json() -> dict:
    return {
        "version": POLICY_VERSION,
        "priceTolerancePct": {"value": PRICE_TOLERANCE_PCT, "source": "AP-4.2"},
        "qtyOverReceivedMilli": {"value": QTY_OVER_RECEIVED_MILLI, "source": "AP-4.3"},
        "taxRoundingPaise": {"value": TAX_ROUNDING_PAISE, "source": "AP-5.1"},
        "duplicateWindowDays": {"value": DUPLICATE_WINDOW_DAYS, "source": "AP-6.1"},
        "receiptHoldDays": {"value": RECEIPT_HOLD_DAYS, "source": "AP-7.3"},
        "approvalMatrix": {
            "source": "AP-7.1",
            "tiers": [
                {"role": "clerk", "maxPaise": CLERK_MAX_PAISE},
                {"role": "manager", "maxPaise": MANAGER_MAX_PAISE},
                {"role": "cfo", "maxPaise": None},
            ],
        },
        "bankChangeMinRole": {"value": BANK_CHANGE_MIN_ROLE, "source": "AP-8.2"},
        "autoApproveBelowPaise": {"value": AUTO_APPROVE_BELOW_PAISE, "source": "AP-7.4"},
    }


def policy_json_text() -> str:
    return json.dumps(policy_json(), indent=2, ensure_ascii=False) + "\n"


def write(directory: Path = CONFIG_DIR) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "ap_policy.md").write_text(policy_markdown())
    (directory / "ap_policy.json").write_text(policy_json_text())


def main() -> None:
    parser = argparse.ArgumentParser(description="Write the AP policy files")
    parser.add_argument("--write", action="store_true", help=f"write to {CONFIG_DIR}")
    args = parser.parse_args()
    if not args.write:
        parser.error("pass --write")
    write()
    print(f"wrote {CONFIG_DIR}")


if __name__ == "__main__":
    main()
