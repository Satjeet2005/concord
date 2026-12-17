import pytest
from datagen.cli import DEFAULT_SEED, build_parser


def test_seed_defaults_to_42():
    assert build_parser().parse_args([]).seed == DEFAULT_SEED == 42


def test_seed_is_parsed_as_int():
    assert build_parser().parse_args(["--seed", "7"]).seed == 7


def test_non_integer_seed_is_rejected():
    with pytest.raises(SystemExit):
        build_parser().parse_args(["--seed", "abc"])
