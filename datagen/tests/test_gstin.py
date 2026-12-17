import pytest
from datagen.gstin import STATE_CODES, check_char, check_gstin, make_gstin

VALID = [
    "29AABCN4821K1ZA",
    "27AAFCV9134M1ZQ",
    "07AACCS2207P1Z8",
    "27AAPFU0939F1ZV",
    "29AAGCB7383J1Z4",
]


@pytest.mark.parametrize("g", VALID)
def test_known_gstins_have_the_right_check_char(g):
    assert check_char(g[:14]) == g[14]
    assert check_gstin(g) == (True, None)


def test_wrong_check_char_is_flagged():
    assert check_gstin("29AABCN4821K1ZB") == (False, "CHECK_DIGIT")


def test_unknown_state_is_flagged_before_the_check_digit():
    for st in ("28", "00", "25"):
        g = f"{st}AABCN4821K1Z"
        g += check_char(g)
        assert check_gstin(g) == (False, "STATE")


@pytest.mark.parametrize(
    "g",
    [
        "",
        "29AABCN4821K1Z",
        "29aabcn4821k1za",
        "29 AABCN 4821K 1ZA",
        "29AABCN4821K0ZA",
        "29AABCN4821K1YA",
    ],
)
def test_format_problems(g):
    assert check_gstin(g) == (False, "FORMAT")


def test_check_char_rejects_bad_input():
    for bad in ("29AABCN4821K1", "29AABCN4821K1ZA", "29aabcn4821k1z", "29AABCN4821K-Z"):
        with pytest.raises(ValueError):
            check_char(bad)


def test_make_gstin_builds_a_valid_gstin_from_state_and_pan():
    g = make_gstin("29", "AABCN4821K")
    assert g.startswith("29AABCN4821K1Z")
    assert check_gstin(g) == (True, None)
    assert make_gstin("27", "AAFCV9134M") == "27AAFCV9134M1ZQ"


def test_state_table_matches_the_documented_set():
    assert (
        "29" in STATE_CODES and "27" in STATE_CODES and "97" in STATE_CODES and "99" in STATE_CODES
    )
    assert "25" not in STATE_CODES and "28" not in STATE_CODES
    assert len(STATE_CODES) == 38
