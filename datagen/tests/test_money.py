import re

import pytest
from datagen.money import (
    div_round_half_up,
    format_amount,
    format_date,
    format_qty,
    line_tax,
    line_taxable,
)


def test_round_half_up_matches_the_prd_rule():
    assert div_round_half_up(5, 2) == 3
    assert div_round_half_up(4, 2) == 2
    assert div_round_half_up(14, 10) == 1
    assert div_round_half_up(16, 10) == 2
    with pytest.raises(ValueError):
        div_round_half_up(-1, 2)
    with pytest.raises(ValueError):
        div_round_half_up(1, 0)


def test_line_taxable_and_tax_use_integer_paise_milli_units_and_basis_points():
    # 10 units at Rs 65,750.00 -> taxable Rs 6,57,500.00; 18% -> Rs 1,18,350.00
    assert line_taxable(10_000, 6_575_000) == 65_750_000
    assert line_tax(65_750_000, 1800) == 11_835_000
    # 2.5 kg at Rs 42.00 = Rs 105.00
    assert line_taxable(2_500, 4_200) == 10_500
    # half-up: 1 paisa at 5% rounds to 0; 10 paise at 5% is exactly 0.5 paisa -> 1
    assert line_tax(1, 500) == 0
    assert line_tax(10, 500) == 1


def test_amount_styles_and_currency_marks():
    assert format_amount(65_750_000, grouping="indian", decimals=True, mark="₹") == "₹ 6,57,500.00"
    assert format_amount(65_750_000, grouping="plain", decimals=False, mark="Rs.") == "Rs.657500"
    assert (
        format_amount(65_750_000, grouping="indian", decimals=False, mark="INR") == "INR 6,57,500/-"
    )
    assert format_amount(12_450_000, grouping="indian", decimals=True, mark="") == "1,24,500.00"
    assert format_amount(5, grouping="indian", decimals=True, mark="") == "0.05"
    assert format_amount(123_456_789, grouping="indian", decimals=True, mark="") == "12,34,567.89"


def test_a_whole_amount_without_decimals_is_refused_when_paise_are_non_zero():
    with pytest.raises(ValueError):
        format_amount(10_050, grouping="plain", decimals=False, mark="")


def test_date_formats():
    assert format_date("2026-11-03", "dmy_slash") == "03/11/2026"
    assert format_date("2026-11-03", "dmy_mon") == "03-Nov-26"
    assert format_date("2026-11-03", "iso") == "2026-11-03"
    assert re.fullmatch(r"\d{2}/\d{2}/\d{4}", format_date("2026-12-17", "dmy_slash"))


def test_quantity_printing_never_uses_floats_for_the_value():
    assert format_qty(10_000, decimals=False) == "10"
    assert format_qty(10_000, decimals=True) == "10.000"
    assert format_qty(2_500, decimals=False) == "2.5"
    assert format_qty(2_500, decimals=True) == "2.500"
