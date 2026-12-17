import json
from collections import Counter

from datagen.catalogue import generate_catalogue
from datagen.gstin import check_gstin
from datagen.money import line_tax, line_taxable
from datagen.plan import BUYER, LAYOUTS, plan_all
from datagen.vendors import generate_vendors


def plans(seed: int = 42):
    return plan_all(seed, generate_vendors(seed), generate_catalogue(seed))


def test_200_cases_split_120_dev_and_80_test():
    ps = plans()
    assert len(ps) == 200
    assert Counter(p.split for p in ps) == {"dev": 120, "test": 80}
    assert len({p.case_id for p in ps}) == 200


def test_buyer_has_valid_gstins_in_karnataka_and_maharashtra_sharing_one_pan():
    assert set(BUYER["gstins"]) == {"29", "27"}
    for state, g in BUYER["gstins"].items():
        assert check_gstin(g) == (True, None)
        assert g[:2] == state and g[2:12] == BUYER["pan"]


def test_shape_of_every_case_follows_the_prd():
    for p in plans():
        assert 1 <= len(p.po.lines) <= 8
        assert 1 <= len(p.grns) <= 2
        assert 1 <= len(p.invoices) <= 2


def test_mix_of_cases_matches_the_prd_proportions():
    ps = plans()
    assert 40 <= sum(p.partial_delivery for p in ps) <= 80  # about 30% partial delivery
    assert 20 <= sum(len(p.invoices) == 2 for p in ps) <= 80  # some second invoices
    assert any(len(p.grns) == 2 for p in ps)


def test_every_layout_is_used_and_a_vendor_always_keeps_its_layout():
    ps = plans()
    assert {p.layout for p in ps} == set(LAYOUTS)
    layout_by_vendor: dict[str, str] = {}
    for p in ps:
        assert layout_by_vendor.setdefault(p.po.vendor["id"], p.layout) == p.layout


def test_clean_cases_never_bill_more_than_accepted_or_ordered_and_always_have_a_receipt():
    for p in plans():
        for pl in p.po.lines:
            accepted = sum(
                gl["qty_received_milli"] - gl["qty_rejected_milli"]
                for g in p.grns
                for gl in g.lines
                if gl["po_line_no"] == pl["line_no"]
            )
            billed = sum(
                il["qty_milli"]
                for inv in p.invoices
                for il in inv.lines
                if il["po_line_no"] == pl["line_no"]
            )
            assert accepted > 0
            assert billed <= accepted <= pl["qty_milli"]


def test_invoice_money_is_integer_paise_and_adds_up_exactly():
    for p in plans():
        for inv in p.invoices:
            taxable = tax = 0
            for il in inv.lines:
                t = line_taxable(il["qty_milli"], il["unit_price_paise"])
                assert il["taxable_paise"] == t
                assert il["tax_paise"] == line_tax(t, il["gst_rate_bp"])
                taxable += t
                tax += il["tax_paise"]
            h = inv.header
            assert all(
                isinstance(h[k], int)
                for k in ("taxable_paise", "cgst_paise", "sgst_paise", "igst_paise", "total_paise")
            )
            assert h["taxable_paise"] == taxable
            assert h["cgst_paise"] + h["sgst_paise"] + h["igst_paise"] == tax
            assert h["total_paise"] == taxable + tax


def test_tax_type_follows_supplier_state_versus_place_of_supply():
    for p in plans():
        for inv in p.invoices:
            h = inv.header
            same_state = h["supplier_gstin"][:2] == h["place_of_supply"]
            assert h["buyer_gstin"][:2] == h["place_of_supply"]
            if same_state:
                assert h["igst_paise"] == 0
                assert abs(h["cgst_paise"] - h["sgst_paise"]) <= len(inv.lines)  # one paisa a line
            else:
                assert h["cgst_paise"] == 0 and h["sgst_paise"] == 0


def test_dates_are_iso_in_order_and_after_the_gst_rate_change():
    for p in plans():
        po_date = p.po.date
        for g in p.grns:
            assert g.received_date >= po_date
        for inv in p.invoices:
            d = inv.header["invoice_date"]
            assert d >= max(g.received_date for g in p.grns)
            assert d > "2025-09-22"
            assert len(d) == 10 and d[4] == "-" and d[7] == "-"


def test_invoice_and_po_numbers_are_unique_where_they_must_be():
    ps = plans()
    po_numbers = [p.po.po_number for p in ps]
    assert len(set(po_numbers)) == len(po_numbers)
    grn_numbers = [g.grn_number for p in ps for g in p.grns]
    assert len(set(grn_numbers)) == len(grn_numbers)
    per_vendor = Counter(
        (p.po.vendor["id"], inv.header["invoice_number"]) for p in ps for inv in p.invoices
    )
    assert max(per_vendor.values()) == 1


def test_same_seed_gives_identical_plans_and_other_seeds_differ():
    a = json.dumps([p.as_dict() for p in plans(42)], sort_keys=True)
    assert a == json.dumps([p.as_dict() for p in plans(42)], sort_keys=True)
    assert a != json.dumps([p.as_dict() for p in plans(43)], sort_keys=True)


def test_some_invoice_lines_omit_the_sku_but_only_when_hsn_can_still_identify_the_po_line():
    ps = plans()
    missing = 0
    for p in ps:
        for inv in p.invoices:
            for il in inv.lines:
                if il["sku"] is None:
                    missing += 1
                    po_line = next(x for x in p.po.lines if x["line_no"] == il["po_line_no"])
                    same_hsn = [x for x in p.po.lines if x["hsn"][:4] == po_line["hsn"][:4]]
                    assert len(same_hsn) == 1
    assert missing > 0
