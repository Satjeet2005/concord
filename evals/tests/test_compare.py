import pytest
from evals.compare import comment, regressions


def test_a_drop_over_two_points_regresses_and_two_points_does_not():
    base = {"route_accuracy": 0.95, "field_accuracy": 0.95}
    got = regressions({"route_accuracy": 0.93, "field_accuracy": 0.9}, base)
    assert [r["metric"] for r in got] == ["field_accuracy"]
    assert got[0]["worse_by"] == pytest.approx(0.05)


def test_false_approval_rate_regresses_when_it_rises():
    assert [
        r["metric"]
        for r in regressions({"false_approval_rate": 0.03}, {"false_approval_rate": 0.0})
    ] == ["false_approval_rate"]
    assert regressions({"false_approval_rate": 0.0}, {"false_approval_rate": 0.03}) == []


def test_improvements_and_missing_values_are_never_regressions():
    assert (
        regressions(
            {"route_accuracy": 0.99, "min_recall_by_code": None},
            {"route_accuracy": 0.9, "min_recall_by_code": 0.9},
        )
        == []
    )


def _report(**m):
    metrics = {"invoices": 30, "gates": {"route_accuracy": True}, **m}
    return {"split": "dev", "sha": "abc", "gates_passed": True, "metrics": metrics}


def test_comment_marks_a_regression_and_blocks():
    bad = regressions({"route_accuracy": 0.8}, {"route_accuracy": 0.95})
    text = comment(_report(route_accuracy=0.8), {"metrics": {"route_accuracy": 0.95}}, bad)
    assert "Eval gate: blocked" in text and "REGRESSION" in text and "-15.0 pts" in text
    assert text.startswith("<!-- concord-eval -->")


def test_comment_passes_without_a_baseline():
    assert "Eval gate: passed" in comment(_report(route_accuracy=0.9), None, [])
