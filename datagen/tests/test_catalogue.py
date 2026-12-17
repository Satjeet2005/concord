import json
import re

from datagen.catalogue import generate_catalogue

ALLOWED_RATES = {0, 500, 1800, 4000}


def test_about_120_skus_in_six_categories():
    cat = generate_catalogue(42)
    assert len(cat) == 120
    assert len({s["category"] for s in cat}) == 6


def test_skus_are_unique_and_shaped_like_codes():
    skus = [s["sku"] for s in generate_catalogue(42)]
    assert len(set(skus)) == len(skus)
    assert all(re.fullmatch(r"[A-Z]{2,4}-[A-Z0-9]+", s) for s in skus)


def test_hsn_is_four_digits_and_rates_are_in_basis_points_from_the_current_slabs():
    for s in generate_catalogue(42):
        assert re.fullmatch(r"\d{4}", s["hsn"]), s
        assert s["gst_rate_bp"] in ALLOWED_RATES, s


def test_rates_are_mostly_5_and_18_with_a_few_0_and_40():
    rates = [s["gst_rate_bp"] for s in generate_catalogue(42)]
    assert sum(r in (500, 1800) for r in rates) >= 100
    assert 1 <= rates.count(0) <= 10
    assert 1 <= rates.count(4000) <= 10


def test_each_sku_has_two_or_three_distinct_synonyms_that_differ_from_the_po_description():
    for s in generate_catalogue(42):
        syn = s["synonyms"]
        assert 2 <= len(syn) <= 3, s
        assert len({x.lower() for x in syn}) == len(syn)
        assert s["description"].lower() not in {x.lower() for x in syn}


def test_prices_are_positive_integer_paise_and_units_are_known():
    for s in generate_catalogue(42):
        assert isinstance(s["unit_price_paise"], int) and s["unit_price_paise"] > 0
        assert s["unit_price_paise"] % 100 == 0  # whole rupees: keeps hand-checking easy
        assert s["uom"] in {"PCS", "KG", "L", "BOX", "PKT", "NOS"}
        assert s["pack_size"] is None or (isinstance(s["pack_size"], int) and s["pack_size"] > 1)


def test_some_skus_have_pack_sizes_so_the_unit_mismatch_injection_is_possible():
    assert sum(s["pack_size"] is not None for s in generate_catalogue(42)) >= 20


def test_dell_example_from_the_prd_exists_with_a_different_invoice_description():
    lap = next(s for s in generate_catalogue(42) if s["sku"] == "LAP-5440")
    assert lap["description"] == "Laptop L5440"
    assert any("Dell Latitude 5440" in x for x in lap["synonyms"])


def test_same_seed_is_identical_and_prices_change_with_the_seed():
    a = json.dumps(generate_catalogue(42), sort_keys=True)
    assert a == json.dumps(generate_catalogue(42), sort_keys=True)
    assert a != json.dumps(generate_catalogue(43), sort_keys=True)
