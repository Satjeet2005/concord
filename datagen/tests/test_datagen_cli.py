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
