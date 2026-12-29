"""Re-score a stored run after a rule change, without a request (T-35).

Reads the run's state file (the outcomes it scored), applies the invoices whose rate-check answer
changed (from `scripts/rate-rescore.ts`) and scores again against the labels. The result is written
beside the original report under a different name and labelled "post-fix re-score, NOT held-out":
the rule was changed after the split was read, so these numbers are not a held-out measurement.
"""

from __future__ import annotations

import argparse
import json
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .metrics import case_results, load_labels, score
from .runner import _git_sha, markdown, outcome_from_json

LABEL = "post-fix re-score, NOT held-out"
CODE = "GST_RATE_INVALID"


def rescore(
    state: dict[str, Any], changes: list[dict[str, Any]], split_dir: Path
) -> dict[str, Any]:
    results = {k: outcome_from_json(v) for k, v in state["results"].items()}
    by_id = {o.invoice_id: k for k, o in results.items()}
    for ch in changes:
        key = by_id[ch["invoiceId"]]
        o = results[key]
        codes = set(o.codes)
        codes.add(CODE) if ch["after"] else codes.discard(CODE)
        status = "exception" if codes and o.status == "ready" else o.status
        results[key] = replace(o, codes=frozenset(codes), status=status)
    labels = [lab for lab in load_labels(split_dir) if lab.key in results]
    metrics = score(labels, results)
    gates = [v for v in metrics["gates"].values() if v is not None]
    return {
        "label": LABEL,
        "split": split_dir.name,
        "sha": _git_sha(),
        "at": datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ"),
        "cases": len(labels),
        "changed_invoices": [c["invoiceId"] for c in changes],
        "case_results": case_results(labels, results),
        "metrics": metrics,
        "gates_passed": all(gates) and len(gates) == len(metrics["gates"]),
    }


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--state", required=True, help="state_test.json of the run")
    p.add_argument("--changes", required=True, help="output of scripts/rate-rescore.ts")
    p.add_argument("--split-dir", required=True)
    p.add_argument("--out-dir", required=True)
    a = p.parse_args(argv)
    state = json.loads(Path(a.state).read_text())
    changes = json.loads(Path(a.changes).read_text())["changes"]
    report = rescore(state, changes, Path(a.split_dir))
    out = Path(a.out_dir)
    stem = f"postfix-rescore_{report['at']}_{report['sha']}"
    (out / f"{stem}.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    banner = f"> **{LABEL}.** Not a held-out result. The official T-26b report is unchanged.\n\n"
    (out / f"{stem}.md").write_text(banner + markdown(report))
    print(banner + markdown(report))
    return 0 if report["gates_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
