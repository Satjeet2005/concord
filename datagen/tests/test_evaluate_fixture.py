from collections import Counter

from datagen import evaluate_fixture as ef


def test_the_committed_evaluator_fixture_is_current():
    """Refresh with `uv run python -m datagen.evaluate_fixture --write`."""
    assert ef.FIXTURE.read_text() == ef.expected_text()


def test_the_fixture_covers_every_rule_code_and_clean_invoices():
    data = ef.fixture_data()
    invoices = [i for c in data["cases"] for i in c["invoices"]]
    assert len(invoices) == 160
    seen = Counter(code for i in invoices for code, _ in i["expected"])
    assert set(seen) == {
        "GSTIN_INVALID", "VENDOR_MISMATCH", "NO_PO", "TAX_TYPE_MISMATCH", "GST_RATE_INVALID",
        "TAX_MATH_ERROR", "UNMATCHED_LINE", "PRICE_VARIANCE", "QTY_OVER_RECEIVED",
        "QTY_OVER_ORDERED", "NO_RECEIPT", "DUPLICATE_INVOICE", "BANK_CHANGED",
    }  # fmt: skip
    assert any(not i["expected"] for i in invoices)
    assert len(data["vendors"]) == 40
