from pathlib import Path

import pytest
from evals.metrics import CaseLabel

from evals import rescore as mod

LABELS = [
    CaseLabel("c_1", "exception", frozenset({"GST_RATE_INVALID", "NO_PO"}), doc_file="a.pdf"),
    CaseLabel("c_2", "ready", frozenset(), doc_file="a.pdf"),
]


def _entry(invoice_id: str, status: str, codes: list[str]) -> dict:
    return {
        "invoice_id": invoice_id,
        "status": status,
        "codes": codes,
        "fields": {},
        "line_matches": [],
        "grounded": 0,
        "cited": 0,
        "prompt_version": "v",
    }


STATE = {
    "results": {
        "c_1__a.pdf": _entry("inv_1", "exception", ["NO_PO"]),
        "c_2__a.pdf": _entry("inv_2", "ready", []),
    }
}


@pytest.fixture(autouse=True)
def _labels(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(mod, "load_labels", lambda _d: LABELS)


def test_adds_the_changed_code_and_labels_the_report_as_not_held_out() -> None:
    base = mod.rescore(STATE, [], Path("x"))
    fixed = mod.rescore(STATE, [{"invoiceId": "inv_1", "before": False, "after": True}], Path("x"))
    assert fixed["label"] == mod.LABEL
    assert "NOT held-out" in fixed["label"]
    assert base["metrics"]["recall_by_code"]["GST_RATE_INVALID"] == 0.0
    assert fixed["metrics"]["recall_by_code"]["GST_RATE_INVALID"] == 1.0
    assert fixed["changed_invoices"] == ["inv_1"]


def test_a_ready_invoice_that_gains_a_code_becomes_an_exception() -> None:
    fixed = mod.rescore(STATE, [{"invoiceId": "inv_2", "before": False, "after": True}], Path("x"))
    row = next(r for r in fixed["case_results"] if r["invoiceId"] == "inv_2")
    assert row["actual"] == {"status": "exception", "codes": ["GST_RATE_INVALID"]}
