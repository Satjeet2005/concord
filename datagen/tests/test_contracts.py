import re
from datetime import date
from decimal import Decimal

from datagen.catalogue import generate_catalogue
from datagen.contracts import (
    contract_clause_for,
    contract_markdown,
    contract_term,
)
from datagen.inject import build_dataset
from datagen.plan import contract_price_paise
from datagen.vendors import generate_vendors

SEED = 42
VENDORS = generate_vendors(SEED)
CATALOGUE = generate_catalogue(SEED)
PLANS = build_dataset(SEED, VENDORS, CATALOGUE)
CONTRACTS = {v["id"]: contract_markdown(SEED, v, CATALOGUE) for v in VENDORS}
CLAUSE = re.compile(r"^### (CT-(\d+)\.(\d+)) (.+)$", re.M)


def clauses(md: str) -> dict[str, str]:
    heads = list(CLAUSE.finditer(md))
    out = {}
    for k, m in enumerate(heads):
        end = heads[k + 1].start() if k + 1 < len(heads) else len(md)
        out[m.group(1)] = re.split(r"^## ", md[m.end() : end], maxsplit=1, flags=re.M)[0].strip()
    return out


def rate_card(md: str) -> dict[str, dict]:
    """sku -> {paise, pack, unit}, read back from the contract's tables."""
    rows: dict[str, dict] = {}
    for line in md.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if line.startswith("|") and len(cells) == 5 and cells[0] not in ("SKU", "---"):
            sku, _desc, unit, pack, price = cells
            rows[sku] = {
                "unit": unit,
                "pack": None if pack == "-" else int(pack),
                "paise": int(Decimal(price.replace(",", "")) * 100),
            }
    return rows


def term(md: str) -> tuple[str, str]:
    return (
        re.search(r"^- Valid from: (\d{4}-\d{2}-\d{2})$", md, re.M).group(1),
        re.search(r"^- Valid to: (\d{4}-\d{2}-\d{2})$", md, re.M).group(1),
    )


def test_one_contract_per_vendor_that_names_the_vendor():
    assert len(CONTRACTS) == 40
    for v in VENDORS:
        md = CONTRACTS[v["id"]]
        assert v["name"] in md and v["gstin"] in md and v["id"] in md
        assert "synthetic" in md.lower()


def test_rate_card_prices_equal_the_generator_contract_prices_for_every_sku():
    for v in VENDORS:
        card = rate_card(CONTRACTS[v["id"]])
        assert set(card) == {s["sku"] for s in CATALOGUE}
        for s in CATALOGUE:
            assert card[s["sku"]]["paise"] == contract_price_paise(
                SEED, v["id"], s["sku"], s["unit_price_paise"]
            )
            assert card[s["sku"]]["pack"] == s["pack_size"]


def test_every_po_line_price_equals_the_vendors_contract_price_on_the_po_date():
    checked = 0
    for p in PLANS:
        v = p.po.vendor
        md = CONTRACTS[v["id"]]
        start, end = term(md)
        assert start <= p.po.date <= end, (p.case_id, p.po.date, start, end)
        card = rate_card(md)
        for ln in p.po.lines:
            row = card[ln["sku"]]
            expected = row["paise"] * (row["pack"] if ln["uom"] == "BOX" else 1)
            assert ln["unit_price_paise"] == expected, (p.case_id, ln["sku"])
            checked += 1
    assert checked > 500


def test_contracts_carry_validity_dates_that_cover_every_generated_po():
    dates = {p.po.date for p in PLANS}
    for v in VENDORS:
        start, end = term(CONTRACTS[v["id"]])
        assert date.fromisoformat(start) < date.fromisoformat(end)
        assert (start, end) == contract_term(SEED, v)
        assert start <= min(d for d in dates if d) and max(dates) <= end
    assert len({term(md) for md in CONTRACTS.values()}) > 5  # terms vary by vendor


def test_clause_ids_are_stable_and_each_rate_card_is_its_own_clause_within_a_chunk():
    cats = list(dict.fromkeys(s["category"] for s in CATALOGUE))
    for v in VENDORS:
        found = clauses(CONTRACTS[v["id"]])
        for i, cat in enumerate(cats, start=1):
            cid = f"CT-3.{i}"
            assert cid == contract_clause_for(CATALOGUE, cat)
            assert f"### {cid} Rate card: {cat}" in CONTRACTS[v["id"]]
            skus = {s["sku"] for s in CATALOGUE if s["category"] == cat}
            assert skus == set(rate_card(found[cid]))
        assert all(len(body) / 4 <= 400 for body in found.values()), v["id"]


def test_a_price_variance_label_names_the_contract_clause_it_breaks():
    cases = [p for p in PLANS if any(i["type"] == "price_variance" for i in p.injections)]
    assert len(cases) >= 12
    for p in cases:
        pr = next(i["params"] for i in p.injections if i["type"] == "price_variance")
        inv_line = next(x for x in p.invoices[-1].lines if x["line_no"] == pr["lineNo"])
        clause = clauses(CONTRACTS[p.po.vendor["id"]])[pr["contractClause"]]
        card = rate_card(clause)
        assert inv_line["sku"] in card or inv_line["sku"] is None
        po_line = next(x for x in p.po.lines if x["line_no"] == inv_line["po_line_no"])
        assert po_line["sku"] in card  # the clause lists this SKU at the PO price


def test_contracts_are_deterministic():
    again = {v["id"]: contract_markdown(SEED, v, CATALOGUE) for v in VENDORS}
    assert again == CONTRACTS
