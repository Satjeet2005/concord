"""Vendor supply contracts: one markdown file per vendor, with a dated rate card.

Contract prices are the ones the planner puts on POs (`contract_price_paise`), so a price
variance can cite the clause it breaks. The rate card is split by category, one `###` clause per
category (CT-3.N), so each clause stays within one retrieval chunk.

All text is synthetic: the vendors and the agreement are fictional.
"""

import random
from datetime import date, timedelta
from typing import Any

from .money import _group_indian
from .plan import BUYER, contract_price_paise

# A contract starts between 1 Apr and 2 Jul 2026 and runs a year. Planned POs are dated 1 Aug to
# 30 Sep 2026, so every PO falls inside every vendor's term.
_TERM_FIRST_START = date(2026, 4, 1)
_TERM_START_SPREAD_DAYS = 93


def contract_term(seed: int, vendor: dict[str, Any]) -> tuple[str, str]:
    """(valid from, valid to) as ISO dates, stable per vendor."""
    r = random.Random(f"{seed}:contract:{vendor['id']}")
    start = _TERM_FIRST_START + timedelta(days=r.randrange(_TERM_START_SPREAD_DAYS))
    end = date(start.year + 1, start.month, start.day) - timedelta(days=1)
    return start.isoformat(), end.isoformat()


def categories(catalogue: list[dict[str, Any]]) -> list[str]:
    """Categories in catalogue order; the rate-card clause number follows this order."""
    return list(dict.fromkeys(s["category"] for s in catalogue))


def contract_clause_for(catalogue: list[dict[str, Any]], category: str) -> str:
    """The rate-card clause id that lists a category, for example CT-3.2."""
    return f"CT-3.{categories(catalogue).index(category) + 1}"


def _amount(paise: int) -> str:
    return f"{_group_indian(str(paise // 100))}.{paise % 100:02d}"


def contract_markdown(seed: int, vendor: dict[str, Any], catalogue: list[dict[str, Any]]) -> str:
    start, end = contract_term(seed, vendor)
    cats = categories(catalogue)
    out = [
        f"# Supply agreement: {vendor['name']}",
        "",
        "Synthetic document for testing. Not a real agreement.",
        "",
        f"- Vendor ID: {vendor['id']}",
        f"- Supplier: {vendor['name']}, {vendor['city']}, {vendor['state_name']}",
        f"- Supplier GSTIN: {vendor['gstin']}",
        f"- Buyer: {BUYER['name']}",
        f"- Valid from: {start}",
        f"- Valid to: {end}",
        "",
        "## 1. Parties and term",
        "",
        "### CT-1.1 Parties",
        "",
        f"This agreement is between {BUYER['name']} (the buyer) and {vendor['name']} (the "
        "supplier) for the supply of the goods listed in the rate card.",
        "",
        "### CT-1.2 Term",
        "",
        f"The agreement is valid from {start} to {end}. A purchase order dated within this "
        "period is priced at the rate card.",
        "",
        "## 2. Pricing",
        "",
        "### CT-2.1 Pricing basis",
        "",
        "Prices are in Indian rupees per unit, excluding GST. GST is charged on top at the rate "
        "that applies to the item on the invoice date.",
        "",
        "### CT-2.2 Price changes",
        "",
        "The supplier invoices at the rate card price on the purchase order. A different unit "
        "price needs a revised purchase order before the invoice is raised.",
        "",
        "## 3. Rate card",
        "",
    ]
    for i, cat in enumerate(cats, start=1):
        out += [
            f"### CT-3.{i} Rate card: {cat}",
            "",
            f"Valid from {start} to {end}. Unit price in INR, excluding GST. Pack is the number "
            "of pieces in one box when the item can be ordered by the box.",
            "",
            "| SKU | Description | Unit | Pack | Price |",
            "| --- | --- | --- | --- | --- |",
        ]
        for s in (x for x in catalogue if x["category"] == cat):
            price = contract_price_paise(seed, vendor["id"], s["sku"], s["unit_price_paise"])
            pack = s["pack_size"] or "-"
            out.append(
                f"| {s['sku']} | {s['description']} | {s['uom']} | {pack} | {_amount(price)} |"
            )
        out.append("")
    out += [
        "## 4. Delivery and invoicing",
        "",
        "### CT-4.1 Delivery and receipt",
        "",
        "Goods are delivered to the ship-to address on the purchase order. The buyer records "
        "what it accepts on a goods receipt note. Rejected goods are not payable.",
        "",
        "### CT-4.2 Invoicing",
        "",
        "Each invoice quotes the purchase order number and bills only goods accepted on a "
        "goods receipt. The bank account on an invoice must be the one on the buyer's vendor "
        "master. A change of bank account is made in writing and confirmed by a call-back "
        "before it is used.",
        "",
        "## 5. Payment",
        "",
        "### CT-5.1 Payment terms",
        "",
        "The buyer pays an approved invoice within 30 days of the invoice date.",
        "",
    ]
    return "\n".join(out)
