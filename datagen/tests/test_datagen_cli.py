import json

import pytest
from datagen.cli import DEFAULT_SEED, build_parser, main


def test_seed_defaults_to_42():
    assert build_parser().parse_args([]).seed == DEFAULT_SEED == 42


def test_seed_is_parsed_as_int():
    assert build_parser().parse_args(["--seed", "7"]).seed == 7


def test_non_integer_seed_is_rejected():
    with pytest.raises(SystemExit):
        build_parser().parse_args(["--seed", "abc"])


def test_main_writes_vendors_and_catalogue(tmp_path, capsys):
    assert main(["--seed", "42", "--out", str(tmp_path), "--no-pdf"]) == 0
    vendors = json.loads((tmp_path / "vendors.json").read_text())
    catalogue = json.loads((tmp_path / "catalogue.json").read_text())
    assert len(vendors) == 40 and len(catalogue) == 120
    assert "40 vendors" in capsys.readouterr().out
    assert len(list(tmp_path.glob("*/labels/*.json"))) == 200


def test_main_output_is_byte_identical_for_the_same_seed(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    main(["--seed", "42", "--out", str(a), "--no-pdf"])
    main(["--seed", "42", "--out", str(b), "--no-pdf"])
    for name in ("vendors.json", "catalogue.json"):
        assert (a / name).read_bytes() == (b / name).read_bytes()


def test_number_offset_shifts_po_and_grn_numbers_only(tmp_path):
    """A second dataset in one database needs PO and GRN numbers that do not repeat the first's."""
    import datagen.plan as plan
    from datagen.catalogue import generate_catalogue
    from datagen.plan import plan_case
    from datagen.vendors import generate_vendors

    vendors, cat = generate_vendors(7), generate_catalogue(7)
    try:
        plan.NUMBER_OFFSET = 0
        base = plan_case(7, 12, vendors, cat)
        plan.NUMBER_OFFSET = 1000
        moved = plan_case(7, 12, vendors, cat)
    finally:
        plan.NUMBER_OFFSET = 0
    assert base.po.po_number == "PO/26-27/0012"
    assert moved.po.po_number == "PO/26-27/1012"
    assert [g.grn_number for g in base.grns][0] == "GRN-0012-1"
    assert [g.grn_number for g in moved.grns][0] == "GRN-1012-1"
    # Nothing else moves: same lines, same ids.
    assert base.po.lines == moved.po.lines
    assert base.po.po_id == moved.po.po_id
