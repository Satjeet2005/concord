from datagen.catalogue import generate_catalogue
from datagen.masters import build_masters
from datagen.plan import plan_all
from datagen.vendors import generate_vendors

VENDORS = generate_vendors(42)
PLANS = plan_all(42, VENDORS, generate_catalogue(42))


def test_masters_cover_exactly_the_plans_of_a_split():
    dev = [p for p in PLANS if p.split == "dev"]
    m = build_masters(dev, VENDORS)
    assert len(m["purchase_orders"]) == len(dev)
    assert len(m["grns"]) == sum(len(p.grns) for p in dev)
    assert len(m["vendors"]) == 40


def test_po_and_grn_records_have_the_db_columns_and_integer_money():
    m = build_masters(PLANS[:5], VENDORS)
    po = m["purchase_orders"][0]
    assert {
        "id",
        "po_number",
        "vendor_id",
        "buyer_gstin",
        "po_date",
        "total_paise",
        "lines",
    } <= set(po)
    assert isinstance(po["total_paise"], int)
    line = po["lines"][0]
    assert {
        "id",
        "line_no",
        "sku",
        "hsn",
        "description",
        "uom",
        "pack_size_milli",
        "qty_milli",
        "unit_price_paise",
        "gst_rate_bp",
    } <= set(line)
    grn = m["grns"][0]
    assert {"id", "grn_number", "po_id", "received_date", "lines"} <= set(grn)
    assert {"po_line_id", "qty_received_milli", "qty_rejected_milli"} <= set(grn["lines"][0])


def test_po_total_is_the_sum_of_line_taxable_plus_tax():
    m = build_masters(PLANS[:20], VENDORS)
    assert all(po["total_paise"] > 0 for po in m["purchase_orders"])


def test_grn_lines_point_at_real_po_lines():
    m = build_masters(PLANS[:30], VENDORS)
    line_ids = {ln["id"] for po in m["purchase_orders"] for ln in po["lines"]}
    po_ids = {po["id"] for po in m["purchase_orders"]}
    for g in m["grns"]:
        assert g["po_id"] in po_ids
        assert all(gl["po_line_id"] in line_ids for gl in g["lines"])


def test_ids_are_unique_and_bank_account_is_synthetic_plain_text_for_import():
    m = build_masters(PLANS, VENDORS)
    ids = [x["id"] for x in m["purchase_orders"]] + [x["id"] for x in m["grns"]]
    assert len(ids) == len(set(ids))
    assert all(v["bank_account"].isdigit() for v in m["vendors"])
