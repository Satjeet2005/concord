from collections import Counter

from datagen import rules_fixture as rf


def test_the_committed_gst_rules_fixture_is_current():
    """`uv run python -m datagen.rules_fixture --write` refreshes packages/core/test/fixtures/."""
    assert rf.FIXTURE.read_text() == rf.expected_text()


def test_the_fixture_covers_every_gst_code_and_clean_invoices():
    rows = rf.fixture_data()
    assert len(rows) == 160
    seen = Counter(code for r in rows for code, _ in r["expected"])
    assert set(seen) == rf.GST_CODES
    assert any(not r["expected"] for r in rows)
