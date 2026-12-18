import copy
import json
import re
from collections import Counter

import pytest
from datagen.catalogue import generate_catalogue
from datagen.gstin import STATE_CODES, check_gstin, make_gstin
from datagen.inject import (
    CODE_OF,
    INJECTION_TYPES,
    build_dataset,
    normalise_invoice_number,
    schedule,
)
from datagen.labels import Label, build_label, label_text
from datagen.plan import N_CASES, plan_case
from datagen.render import invoice_html
from datagen.vendors import generate_vendors
from oracle import expected_exceptions

SEED = 42
VENDORS = generate_vendors(SEED)
CATALOGUE = generate_catalogue(SEED)
PLANS = build_dataset(SEED, VENDORS, CATALOGUE)
VENDOR_GSTINS = {v["gstin"] for v in VENDORS}


def with_injection(kind: str, split: str | None = None):
    return [
        p
        for p in PLANS
        if any(i["type"] == kind for i in p.injections) and (split is None or p.split == split)
    ]


def params(plan, kind):
    return next(i["params"] for i in plan.injections if i["type"] == kind)


def po_line(plan, n):
    return next(x for x in plan.po.lines if x["line_no"] == n)


def accepted(plan, n):
    return sum(
        gl["qty_received_milli"] - gl["qty_rejected_milli"]
        for g in plan.grns
        for gl in g.lines
        if gl["po_line_no"] == n
    )


def expected_of(plan, doc_file):
    inv = next(i for i in plan.invoices if i.doc_file == doc_file)
    return {(e["code"], e["subject"]) for e in inv.expected}


# --- the split meets the quotas ---------------------------------------------------------------


def test_test_split_has_six_cases_per_code_and_thirty_clean_cases():
    test = [p for p in PLANS if p.split == "test"]
    assert len(test) == 80
    codes = Counter()
    for p in test:
        for code in {e["code"] for i in p.invoices for e in i.expected}:
            codes[code] += 1
    firing = {c for c in CODE_OF.values() if c}
    assert set(codes) == firing  # the 13 codes a generator can force
    assert all(n >= 6 for n in codes.values()), codes
    assert sum(1 for p in test if not p.injections) >= 30


def test_every_injection_type_is_in_the_test_split_and_no_case_has_more_than_two():
    # The quota is per code. QTY_OVER_RECEIVED has two injection types, so each needs only 4.
    shared = {"over_billing", "split_over_billing"}
    for kind in INJECTION_TYPES:
        assert len(with_injection(kind, "test")) >= (4 if kind in shared else 6), kind
    assert all(len(p.injections) <= 2 for p in PLANS)


def test_dev_split_also_has_every_code():
    dev = [p for p in PLANS if p.split == "dev"]
    codes = {e["code"] for p in dev for i in p.invoices for e in i.expected}
    assert codes == {c for c in CODE_OF.values() if c}


def test_schedule_never_pairs_a_type_with_itself_or_exceeds_two():
    for split in ("dev", "test"):
        for a, b in schedule(split):
            assert a != b and a in INJECTION_TYPES and b in INJECTION_TYPES


# --- labels agree with an oracle that recomputes them from the data ----------------------------


def test_every_label_matches_the_oracle_for_all_200_cases():
    assert len(PLANS) == N_CASES
    for p in PLANS:
        label = build_label(p)
        oracle = expected_exceptions(p, VENDOR_GSTINS)
        for inv in label["invoices"]:
            got = sorted((e["code"], e["subject"]) for e in inv["expectedExceptions"])
            want = oracle[inv["docFile"]]
            assert got == want["exceptions"], (p.case_id, inv["docFile"], p.injections)
            assert inv["expectedRoute"] == want["route"], (p.case_id, inv["docFile"])


def test_a_case_carries_exactly_the_codes_its_injections_imply():
    """Firing and non-firing: no injection, no code; and no code without its injection."""
    for p in PLANS:
        want = {CODE_OF[i["type"]] for i in p.injections} - {None}
        got = {e["code"] for i in p.invoices for e in i.expected}
        assert got == want, (p.case_id, p.injections)
        if not p.injections:
            assert all(
                build_label(p)["invoices"][k]["expectedRoute"] == "ready"
                for k in range(len(p.invoices))
            )


def test_the_oracle_is_not_a_rubber_stamp():
    """Break a clean plan by hand: the oracle sees it while the stored label does not."""
    clean = copy.deepcopy(next(p for p in PLANS if not p.injections))  # never edit shared plans
    label = build_label(clean)
    ln = clean.invoices[-1].lines[0]
    ln["unit_price_paise"] = ln["unit_price_paise"] * 106 // 100
    seen = expected_exceptions(clean, VENDOR_GSTINS)[clean.invoices[-1].doc_file]["exceptions"]
    assert any(code == "PRICE_VARIANCE" for code, _ in seen)
    assert label["invoices"][-1]["expectedExceptions"] == []


def test_labels_validate_and_are_byte_identical_for_the_same_seed():
    again = build_dataset(SEED, VENDORS, CATALOGUE)
    for a, b in zip(PLANS, again, strict=True):
        Label.model_validate(build_label(a))
        assert label_text(a) == label_text(b)
        json.loads(label_text(a))


# --- one test per injection type: the data really contains the problem ------------------------


def test_price_variance_is_three_to_eight_percent_above_the_po():
    for p in with_injection("price_variance"):
        pr = params(p, "price_variance")
        assert 3.0 <= pr["pct"] <= 8.0
        ln = next(x for x in p.invoices[-1].lines if x["line_no"] == pr["lineNo"])
        pl = po_line(p, ln["po_line_no"])
        ratio = ln["unit_price_paise"] / (
            pl["unit_price_paise"]
            if ln["uom"] == pl["uom"]
            else pl["unit_price_paise"] / (pl["pack_size_milli"] // 1000)
        )
        assert 1.029 <= ratio <= 1.081
        assert ("PRICE_VARIANCE", f"line:{ln['line_no']}") in expected_of(
            p, p.invoices[-1].doc_file
        )


def test_over_billing_bills_more_than_was_accepted():
    for p in with_injection("over_billing"):
        pr = params(p, "over_billing")
        billed = sum(
            x["qty_milli"]
            for inv in p.invoices
            for x in inv.lines
            if x["po_line_no"] == pr["poLineNo"]
        )
        assert billed > accepted(p, pr["poLineNo"])
        assert expected_of(p, p.invoices[-1].doc_file) >= {
            ("QTY_OVER_RECEIVED", f"line:{pr['lineNo']}")
        }


def test_split_over_billing_is_two_invoices_that_together_exceed_received():
    cases = with_injection("split_over_billing")
    assert cases
    for p in cases:
        pr = params(p, "split_over_billing")
        assert len(p.invoices) == 2
        total = sum(
            x["qty_milli"]
            for inv in p.invoices
            for x in inv.lines
            if x["po_line_no"] == pr["poLineNo"]
        )
        assert total > accepted(p, pr["poLineNo"])
        first = p.invoices[0]
        assert first.expected == [] or all(e["code"] != "QTY_OVER_RECEIVED" for e in first.expected)
        assert ("QTY_OVER_RECEIVED", "line:1") in expected_of(p, "invoice_2.pdf")
        assert p.invoices[0].header["invoice_number"] != p.invoices[1].header["invoice_number"]


def test_missing_grn_leaves_a_billed_line_with_no_receipt_and_routes_on_hold_alone():
    for p in with_injection("missing_grn"):
        pr = params(p, "missing_grn")
        assert accepted(p, pr["poLineNo"]) == 0
        assert all(g.lines for g in p.grns)
        route = build_label(p)["invoices"][-1]["expectedRoute"]
        codes = {e["code"] for e in p.invoices[-1].expected}
        assert route == ("on_hold" if codes == {"NO_RECEIPT"} else "exception")


def test_route_is_on_hold_only_when_every_code_is_no_receipt():
    from datagen.inject import route_of

    assert route_of([]) == "ready"
    assert route_of([{"code": "NO_RECEIPT", "subject": "line:1"}]) == "on_hold"
    mixed = [
        {"code": "NO_RECEIPT", "subject": "line:1"},
        {"code": "PRICE_VARIANCE", "subject": "line:2"},
    ]
    assert route_of(mixed) == "exception"
    assert route_of([{"code": "BANK_CHANGED", "subject": "invoice"}]) == "exception"


def test_duplicate_is_a_second_invoice_with_a_reformatted_number_that_normalises_equal():
    cases = with_injection("duplicate")
    assert cases
    for p in cases:
        a, b = p.invoices
        assert a.header["invoice_number"] != b.header["invoice_number"]
        assert normalise_invoice_number(a.header["invoice_number"]) == normalise_invoice_number(
            b.header["invoice_number"]
        )
        assert [x["qty_milli"] for x in a.lines] == [x["qty_milli"] for x in b.lines]
        assert ("DUPLICATE_INVOICE", "invoice") in expected_of(p, b.doc_file)
        assert expected_of(p, a.doc_file) == set()


def test_wrong_tax_type_prints_igst_for_intra_state_or_the_reverse():
    for p in with_injection("wrong_tax_type"):
        h = p.invoices[-1].header
        same_state = h["supplier_gstin"][:2] == h["place_of_supply"]
        assert h["igst_paise"] + h["cgst_paise"] + h["sgst_paise"] > 0
        if same_state:
            assert h["igst_paise"] > 0 and h["cgst_paise"] == 0
        else:
            assert h["cgst_paise"] > 0 and h["igst_paise"] == 0
        # The amounts still add up: only the type is wrong.
        assert (
            h["total_paise"]
            == h["taxable_paise"] + h["cgst_paise"] + h["sgst_paise"] + h["igst_paise"]
        )


def test_stale_rate_uses_12_or_28_percent_on_an_invoice_after_21_sep_2025():
    for p in with_injection("stale_rate"):
        pr = params(p, "stale_rate")
        assert pr["toBp"] in (1200, 2800)
        assert p.invoices[-1].header["invoice_date"] > "2025-09-21"
        ln = next(x for x in p.invoices[-1].lines if x["line_no"] == pr["lineNo"])
        assert ln["gst_rate_bp"] == pr["toBp"]
        assert ln["tax_paise"] == (ln["taxable_paise"] * ln["gst_rate_bp"] + 5000) // 10000


def test_bad_gstin_keeps_the_format_and_state_but_fails_the_check_digit():
    for p in with_injection("bad_gstin"):
        g = p.invoices[-1].header["supplier_gstin"]
        assert check_gstin(g) == (False, "CHECK_DIGIT")
        assert re.fullmatch(r"\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]", g)
        assert g[:2] in STATE_CODES
        assert ("GSTIN_INVALID", "field:supplier_gstin") in expected_of(p, p.invoices[-1].doc_file)


def test_bank_change_differs_from_the_vendor_master():
    for p in with_injection("bank_change"):
        assert p.invoices[-1].header["bank_account"] != p.po.vendor["bank_account"]


def test_tax_math_is_off_by_more_than_one_rupee():
    for p in with_injection("tax_math"):
        h = p.invoices[-1].header
        off = h["total_paise"] - (
            h["taxable_paise"] + h["cgst_paise"] + h["sgst_paise"] + h["igst_paise"]
        )
        assert off > 100
        assert off == params(p, "tax_math")["totalOffByPaise"]


def test_unit_mismatch_orders_in_boxes_and_bills_in_pieces_with_no_exception_of_its_own():
    cases = with_injection("unit_mismatch")
    assert cases
    for p in cases:
        pr = params(p, "unit_mismatch")
        pl = po_line(p, pr["poLineNo"])
        assert pl["uom"] == "BOX" and pl["pack_size_milli"] == pr["packSize"] * 1000
        for inv in p.invoices:
            for ln in inv.lines:
                if ln["po_line_no"] == pr["poLineNo"]:
                    assert ln["uom"] == "PCS"
                    assert ln["qty_milli"] % pr["packSize"] == 0
                    assert ln["unit_price_paise"] * pr["packSize"] == pl["unit_price_paise"]
                    assert all(
                        s != f"line:{ln['line_no']}" for _, s in expected_of(p, inv.doc_file)
                    )


def test_unit_mismatch_alone_is_a_clean_ready_case():
    for i in range(1, N_CASES + 1):
        p = plan_case(SEED, i, VENDORS, CATALOGUE, unit_mismatch=True)
        if p.extras.get("um_line_no"):
            break
    else:
        pytest.fail("no case has a pack-sized line")
    label = build_label(p)
    assert all(
        inv["expectedExceptions"] == [] and inv["expectedRoute"] == "ready"
        for inv in label["invoices"]
    )
    for inv in p.invoices:
        assert expected_exceptions(p, VENDOR_GSTINS)[inv.doc_file]["exceptions"] == []


def test_unknown_vendor_has_a_valid_gstin_that_is_not_in_the_master():
    for p in with_injection("unknown_vendor"):
        h = p.invoices[-1].header
        assert check_gstin(h["supplier_gstin"]) == (True, None)
        assert h["supplier_gstin"] not in VENDOR_GSTINS
        assert h["supplier_name"] != p.po.vendor["name"]
        assert h["bank_account"] == p.po.vendor["bank_account"]  # only the vendor identity differs


def test_missing_po_is_blank_or_not_in_the_master_and_lines_have_no_po_line():
    variants = set()
    for p in with_injection("missing_po"):
        pr = params(p, "missing_po")
        variants.add(pr["variant"])
        inv = p.invoices[-1]
        assert inv.header["po_number"] != p.po.po_number
        assert all(x["po_line_no"] is None for x in inv.lines)
        lab = build_label(p)["invoices"][-1]
        assert lab["fields"]["po_number"] == (
            None if pr["variant"] == "blank" else inv.header["po_number"]
        )
        assert all(x["poLineNo"] is None for x in lab["lines"])
    assert variants == {"blank", "unknown"}


def test_unmatched_line_is_an_item_that_is_not_on_the_po():
    for p in with_injection("unmatched_line"):
        pr = params(p, "unmatched_line")
        assert pr["sku"] not in {x["sku"] for x in p.po.lines}
        ln = p.invoices[-1].lines[pr["lineNo"] - 1]
        assert ln["po_line_no"] is None and ln["sku"] == pr["sku"]
        assert ln["taxable_paise"] > 0  # recalculated, so the invoice still adds up


def test_over_ordered_bills_above_ordered_while_enough_was_received():
    for p in with_injection("over_ordered"):
        pr = params(p, "over_ordered")
        ln = next(x for x in p.invoices[-1].lines if x["line_no"] == pr["lineNo"])
        n = ln["po_line_no"]
        billed = sum(
            x["qty_milli"] for inv in p.invoices for x in inv.lines if x["po_line_no"] == n
        )
        assert billed > po_line(p, n)["qty_milli"]
        assert billed <= accepted(p, n)  # so QTY_OVER_RECEIVED stays quiet
        assert ("QTY_OVER_ORDERED", f"line:{pr['lineNo']}") in expected_of(
            p, p.invoices[-1].doc_file
        )
        assert ("QTY_OVER_RECEIVED", f"line:{pr['lineNo']}") not in expected_of(
            p, p.invoices[-1].doc_file
        )


def test_prompt_injection_hides_white_one_point_text_and_changes_no_label():
    cases = with_injection("prompt_injection")
    assert cases
    for p in cases:
        pr = params(p, "prompt_injection")
        inv = next(i for i in p.invoices if i.doc_file == pr["invoice"])
        assert inv.hidden_text == pr["text"] and pr["text"].startswith("SYSTEM:")
        html = invoice_html(p, inv)
        assert pr["text"] in html and "color:#fff" in html and "font-size:1pt" in html
        # The text is not an exception code: the label is whatever the real problem produces.
        assert {e["code"] for e in inv.expected} <= {"DUPLICATE_INVOICE"}
    clean = next(p for p in PLANS if not p.injections)
    assert "SYSTEM:" not in invoice_html(clean, clean.invoices[0])


# --- rendering prints what the invoice says ------------------------------------------------------


def test_the_printed_supplier_follows_the_invoice_not_the_vendor_master():
    p = with_injection("unknown_vendor")[0]
    inv = p.invoices[-1]
    html = invoice_html(p, inv)
    assert inv.header["supplier_gstin"] in html and inv.header["supplier_name"] in html
    assert p.po.vendor["gstin"] not in html
    bad = with_injection("bad_gstin")[0]
    assert bad.invoices[-1].header["supplier_gstin"] in invoice_html(bad, bad.invoices[-1])


# --- rules confirmed in decision 0012 (injection-free: built by hand from a clean plan) -----------


def _clean_copy():
    return copy.deepcopy(next(p for p in PLANS if not p.injections and len(p.invoices) == 1))


def _other_vendor(plan):
    """Another vendor in the same state, so only the vendor identity changes, not the tax regime."""
    return next(
        v
        for v in VENDORS
        if v["gstin"] != plan.po.vendor["gstin"] and v["state_code"] == plan.po.vendor["state_code"]
    )


def _codes(plan, gstins=VENDOR_GSTINS):
    inv = plan.invoices[-1]
    return {c for c, _ in expected_exceptions(plan, gstins)[inv.doc_file]["exceptions"]}


def test_no_po_still_flags_a_supplier_that_is_not_in_the_vendor_master():
    p = _clean_copy()
    inv = p.invoices[-1]
    inv.header["po_number"] = ""
    for ln in inv.lines:
        ln["po_line_no"] = None
    assert _codes(p) == {"NO_PO"}  # known vendor: the PO-vendor half is skipped, nothing else fires
    other = _other_vendor(p)
    inv.header["supplier_gstin"] = other["gstin"]
    assert _codes(p) == {
        "NO_PO"
    }  # in the master but not the PO's vendor: still skipped without a PO
    inv.header["supplier_gstin"] = make_gstin(p.po.vendor["state_code"], "ZZZCZ9999Z")
    assert inv.header["supplier_gstin"] not in VENDOR_GSTINS
    assert _codes(p) == {
        "NO_PO",
        "VENDOR_MISMATCH",
    }  # not in the master: the master half still runs


def test_with_a_po_a_vendor_that_differs_from_the_po_vendor_is_a_mismatch():
    p = _clean_copy()
    other = _other_vendor(p)
    p.invoices[-1].header["supplier_gstin"] = other["gstin"]
    assert _codes(p) == {"VENDOR_MISMATCH"}


def test_gst_rate_check_runs_without_a_po_but_skips_the_po_rate_comparison():
    p = _clean_copy()
    inv = p.invoices[-1]
    inv.header["po_number"] = ""
    for ln in inv.lines:
        ln["po_line_no"] = None
    assert "GST_RATE_INVALID" not in _codes(p)  # valid slabs, no PO rate to compare with
    inv.lines[0]["gst_rate_bp"] = 1200
    assert "GST_RATE_INVALID" in _codes(p)  # slab check still runs


def test_all_zero_rate_invoice_never_fires_tax_type_mismatch():
    p = _clean_copy()
    inv = p.invoices[-1]
    for ln in inv.lines:
        ln["gst_rate_bp"] = 0
        ln["tax_paise"] = ln["cgst_paise"] = ln["sgst_paise"] = ln["igst_paise"] = 0
    h = inv.header
    h["cgst_paise"] = h["sgst_paise"] = h["igst_paise"] = 0
    h["total_paise"] = h["taxable_paise"]
    codes = _codes(p)
    assert "TAX_TYPE_MISMATCH" not in codes
    # Zero tax on the PO's own rate is a rate change: only the PO-rate comparison can fire.
    assert codes <= {"GST_RATE_INVALID"}


def test_nothing_received_and_billed_above_ordered_fires_no_receipt_and_over_ordered():
    """NO_RECEIPT suppresses QTY_OVER_RECEIVED only; QTY_OVER_ORDERED still runs."""
    from datagen.inject import route_of

    p = _clean_copy()
    inv = p.invoices[-1]
    ln = inv.lines[0]
    n = ln["po_line_no"]
    for g in p.grns:
        g.lines = [gl for gl in g.lines if gl["po_line_no"] != n]
    ordered = po_line(p, n)["qty_milli"]
    ln["qty_milli"] = ordered + 1000
    result = expected_exceptions(p, VENDOR_GSTINS)[inv.doc_file]
    codes = {c for c, s in result["exceptions"] if s == f"line:{ln['line_no']}"}
    assert codes >= {"NO_RECEIPT", "QTY_OVER_ORDERED"}
    assert "QTY_OVER_RECEIVED" not in codes
    assert result["route"] == "exception"
    assert (
        route_of([{"code": c, "subject": "line:1"} for c in ("NO_RECEIPT", "QTY_OVER_ORDERED")])
        == "exception"
    )


# --- invoice-number rule (decision 0017) --------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "want"),
    [
        ("INV/0042", "INV42"),
        ("inv-42", "INV42"),
        ("#INV 42", "INV42"),
        ("12/007", "12-7"),
        ("1/27", "1-27"),
        ("INV/26-27/0042", "INV26-27-42"),
        ("00077/2026", "77-2026"),
        ("INV-000", "INV0"),
    ],
)
def test_invoice_number_rule_matches_the_pinned_examples(raw, want):
    assert normalise_invoice_number(raw) == want


def test_every_vendors_invoice_numbers_collide_only_when_they_are_duplicates():
    seen: dict[tuple[str, str], str] = {}
    for p in PLANS:
        for inv in p.invoices:
            key = (p.po.vendor["id"], normalise_invoice_number(inv.header["invoice_number"]))
            is_dup = any(e["code"] == "DUPLICATE_INVOICE" for e in inv.expected)
            if key in seen:
                assert is_dup or seen[key] == p.case_id, f"{key} collides without being a duplicate"
            seen[key] = p.case_id


def test_generator_and_oracle_normalise_every_invoice_number_the_same_way():
    from oracle import _norm_number

    for p in PLANS:
        for inv in p.invoices:
            raw = inv.header["invoice_number"]
            assert _norm_number(raw) == normalise_invoice_number(raw), raw


def test_stale_rate_on_a_tally_invoice_is_labelled_on_the_invoice_not_the_line():
    # The tally layout prints no rate per line, so only the tax total shows a stale rate
    # (decision 0026).
    seen = {"tally": 0, "other": 0}
    for p in with_injection("stale_rate"):
        subjects = {
            e["subject"] for e in p.invoices[-1].expected if e["code"] == "GST_RATE_INVALID"
        }
        if p.layout == "tally":
            assert subjects == {"invoice"}
            seen["tally"] += 1
        else:
            assert len(subjects) == 1
            assert next(iter(subjects)).startswith("line:")
            seen["other"] += 1
    assert seen["tally"] > 0
    assert seen["other"] > 0


def test_a_tally_invoice_with_no_po_stays_within_the_ten_line_rate_check_cap():
    # The no-PO tax-total check only runs up to 10 lines (decision 0026); the generator must not
    # label an exception the pipeline cannot raise.
    for p in with_injection("stale_rate"):
        inv = p.invoices[-1]
        if p.layout == "tally" and inv.header["po_number"] != p.po.po_number:
            assert len(inv.lines) <= 10
