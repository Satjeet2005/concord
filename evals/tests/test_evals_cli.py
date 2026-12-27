import pytest
from evals.cli import DEFAULT_MAX_REQUESTS, build_parser, validate


def parse(*argv: str):
    return build_parser().parse_args(["--base-url", "http://localhost:8787", *argv])


def test_defaults_protect_the_free_tier():
    args = parse("--split", "dev")
    assert args.max_requests == DEFAULT_MAX_REQUESTS == 250
    assert args.rpm == 12
    assert args.slice is None


def test_dev_split_needs_no_ci_flag():
    validate(parse("--split", "dev"))


def test_test_split_is_refused_without_ci():
    with pytest.raises(SystemExit):
        validate(parse("--split", "test"))


def test_test_split_is_allowed_with_ci():
    validate(parse("--split", "test", "--ci"))


def test_unknown_split_is_rejected():
    with pytest.raises(SystemExit):
        parse("--split", "train")


def test_post_needs_a_real_api_and_a_ci_token(monkeypatch):
    import pytest
    from evals.cli import build_parser, validate

    monkeypatch.delenv("CONCORD_CI_TOKEN", raising=False)
    with pytest.raises(SystemExit):
        validate(build_parser().parse_args(["--split", "dev", "--stub", "--post"]))
    with pytest.raises(SystemExit):
        validate(build_parser().parse_args(["--split", "dev", "--base-url", "http://x", "--post"]))
    monkeypatch.setenv("CONCORD_CI_TOKEN", "t")
    validate(build_parser().parse_args(["--split", "dev", "--base-url", "http://x", "--post"]))
