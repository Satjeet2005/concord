import json

from datagen import masters_fixture as mf


def test_the_committed_sample_is_current():
    """`uv run python -m datagen.masters_fixture --write` refreshes apps/api/test/fixtures/."""
    for name, text in mf.expected_text().items():
        assert (mf.FIXTURE_DIR / name).read_text() == text, name


def test_the_sample_has_all_vendors_and_a_manifest_that_matches_its_files():
    files = {n: json.loads(t) for n, t in mf.expected_text().items()}
    counts = files["manifest.json"]["counts"]
    assert counts["vendors"] == len(files["vendors.json"]) == 40
    assert counts["purchase_orders"] == len(files["purchase_orders.json"]) == mf.CASES
    assert counts["grns"] == len(files["grns.json"])
    assert any(len(g["lines"]) for g in files["grns.json"])
