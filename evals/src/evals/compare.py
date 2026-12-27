"""T-25: compare a run with the baseline from `main`, and write the PR comment.

A metric regresses when it moves the wrong way by more than 2 points (0.02). For rates, lower is
worse; for `false_approval_rate`, higher is worse. A metric that is missing on either side is
reported but never counted as a regression (a slice that lacks a code has no recall for it).
"""

from typing import Any

MAX_DROP = 0.02
# metric -> True when a higher value is better
DIRECTION = {
    "false_approval_rate": False,
    "exception_recall": True,
    "exception_precision": True,
    "route_accuracy": True,
    "field_accuracy": True,
    "grounded_rate": True,
    "line_match_f1": True,
    "min_recall_by_code": True,
}


def regressions(
    current: dict[str, Any], baseline: dict[str, Any], max_drop: float = MAX_DROP
) -> list[dict[str, Any]]:
    out = []
    for name, higher_better in DIRECTION.items():
        now, then = current.get(name), baseline.get(name)
        if now is None or then is None:
            continue
        worse_by = (then - now) if higher_better else (now - then)
        if worse_by > max_drop + 1e-12:
            out.append({"metric": name, "baseline": then, "current": now, "worse_by": worse_by})
    return out


def comment(report: dict[str, Any], baseline: dict[str, Any] | None, bad: list[dict[str, Any]]):
    """The Markdown for the PR comment: every metric, its gate, and the change from main."""
    m = report["metrics"]
    base = (baseline or {}).get("metrics", {})
    flagged = {b["metric"] for b in bad}
    rows = ["| Metric | Now | main | Change | Gate |", "| --- | --- | --- | --- | --- |"]
    for name in DIRECTION:
        now, then = m.get(name), base.get(name)
        gate = m["gates"].get(name)
        delta = "" if now is None or then is None else f"{(now - then) * 100:+.1f} pts"
        mark = " **REGRESSION**" if name in flagged else ""
        rows.append(
            f"| {name} | {'n/a' if now is None else f'{now:.3f}'} "
            f"| {'n/a' if then is None else f'{then:.3f}'} | {delta}{mark} "
            f"| {'n/a' if gate is None else ('pass' if gate else 'FAIL')} |"
        )
    verdict = "blocked" if bad or not report["gates_passed"] else "passed"
    head = (
        f"<!-- concord-eval -->\n### Eval gate: {verdict}\n\n"
        f"Synthetic data, `{report['split']}` split, {m['invoices']} invoices "
        f"({report['sha']}). A drop of more than {MAX_DROP * 100:.0f} points against `main` "
        "blocks.\n\n"
    )
    return head + "\n".join(rows) + "\n"
