import json
import re

from datagen.gstin import check_gstin
from datagen.vendors import generate_vendors

PAN = re.compile(r"^[A-Z]{3}C[A-Z]\d{4}[A-Z]$")
IFSC = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")


def test_generates_forty_vendors_across_eight_states():
    vendors = generate_vendors(42)
    assert len(vendors) == 40
    assert len({v["state_code"] for v in vendors}) == 8


def test_buyer_states_are_among_the_vendor_states():
    states = {v["state_code"] for v in generate_vendors(42)}
    assert {"29", "27"} <= states


def test_every_gstin_is_valid_unique_and_built_from_its_own_pan_and_state():
    vendors = generate_vendors(42)
    assert len({v["gstin"] for v in vendors}) == 40
    assert len({v["pan"] for v in vendors}) == 40
    for v in vendors:
        assert check_gstin(v["gstin"]) == (True, None)
        assert v["gstin"][:2] == v["state_code"]
        assert v["gstin"][2:12] == v["pan"]


def test_pans_are_company_pans():
    for v in generate_vendors(42):
        assert PAN.match(v["pan"]), v["pan"]


def test_bank_details_are_well_formed_and_the_account_is_synthetic_plain_text():
    for v in generate_vendors(42):
        assert IFSC.match(v["bank_ifsc"]), v["bank_ifsc"]
        assert v["bank_account"].isdigit() and 9 <= len(v["bank_account"]) <= 18


def test_ids_have_the_vendor_prefix_and_are_unique():
    ids = [v["id"] for v in generate_vendors(42)]
    assert len(set(ids)) == 40
    assert all(re.fullmatch(r"ven_[0-9A-HJKMNP-TV-Z]{26}", i) for i in ids)


def test_names_are_unique_and_non_empty():
    names = [v["name"] for v in generate_vendors(42)]
    assert len(set(names)) == 40 and all(n.strip() for n in names)


def test_same_seed_is_byte_identical_and_a_different_seed_differs():
    a = json.dumps(generate_vendors(42), sort_keys=True)
    assert a == json.dumps(generate_vendors(42), sort_keys=True)
    assert a != json.dumps(generate_vendors(43), sort_keys=True)
