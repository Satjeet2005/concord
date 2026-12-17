import json
from pathlib import Path

from datagen.gstin import check_gstin
from datagen.gstin_fixture import FIXTURE_PATH, build_cases, fixture_text

ROOT = Path(__file__).resolve().parents[2]


def test_fixture_path_is_inside_the_core_package_tests():
    assert FIXTURE_PATH == ROOT / "packages/core/test/fixtures/gstin-cross-language.json"


def test_builds_1000_cases_covering_every_verdict():
    cases = build_cases(42)
    assert len(cases["gstins"]) == 1000
    reasons = {None if c["valid"] else c["reason"] for c in cases["gstins"]}
    assert reasons == {None, "FORMAT", "STATE", "CHECK_DIGIT"}


def test_every_case_matches_the_python_checker():
    for c in build_cases(42)["gstins"]:
        ok, reason = check_gstin(c["gstin"])
        assert c["valid"] is ok
        if not ok:
            assert c["reason"] == reason


def test_committed_fixture_is_current_so_typescript_checks_the_same_answers():
    assert FIXTURE_PATH.read_text() == fixture_text(42), (
        "fixture is stale: run `uv run python -m datagen.gstin_fixture --write`"
    )
    json.loads(FIXTURE_PATH.read_text())
