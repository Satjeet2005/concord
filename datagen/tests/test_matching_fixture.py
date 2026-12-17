from datagen import matching_fixture as mf


def test_the_committed_matching_fixture_is_current():
    """Refresh with `uv run python -m datagen.matching_fixture --write`."""
    assert mf.FIXTURE.read_text() == mf.expected_text()


def test_the_fixture_covers_unit_mismatch_and_unmatched_lines():
    rows = mf.fixture_data()
    assert len(rows) == 160
    seen = {i for r in rows for i in r["injections"]}
    assert {"unit_mismatch", "unmatched_line", "split_over_billing", "missing_po"} <= seen
    assert any(None in r["expectedPoLineNos"] and r["hasPo"] for r in rows)
