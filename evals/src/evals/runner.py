"""Drive an API with a generated split, fetch what it decided, and score it against the labels."""

from __future__ import annotations

import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from .metrics import CaseLabel, InvoiceOutcome, load_labels, score

MAX_FILES_PER_BATCH = 50  # PRD upload limit
REQUESTS_PER_CASE = 3  # classify, extract, agent: the planning estimate for the request budget


def _outcome(detail: dict[str, Any]) -> InvoiceOutcome:
    fields = {
        k: (v.get("norm") if isinstance(v, dict) else v)
        for k, v in (detail.get("header") or {}).items()
    }
    lines = frozenset(
        (ln["lineNo"], ln["match"]["poLineNo"]) for ln in detail.get("lines", []) if ln.get("match")
    )
    cited = [
        v for v in (detail.get("header") or {}).values() if isinstance(v, dict) and "grounded" in v
    ]
    return InvoiceOutcome(
        status=detail["status"],
        codes=frozenset(e["code"] for e in detail.get("exceptions", [])),
        fields=fields,
        line_matches=lines,
        grounded=sum(1 for v in cited if v["grounded"]),
        cited=len(cited),
    )


def _git_sha() -> str:
    try:
        return subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, check=True
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "nogit"


def run(
    split_dir: Path,
    *,
    base_url: str,
    ci_token: str | None = None,
    slice_n: int | None = None,
    max_requests: int = 250,
    requests_per_case: int = REQUESTS_PER_CASE,
    poll_seconds: float = 2.0,
    timeout_seconds: float = 15 * 60,
    placeholder_pdfs: bool = False,
) -> dict[str, Any]:
    labels: list[CaseLabel] = load_labels(split_dir)
    if slice_n is not None:
        labels = labels[:slice_n]
    estimate = len(labels) * requests_per_case
    if estimate > max_requests:
        raise SystemExit(
            f"estimated {estimate} model requests is above --max-requests {max_requests}; "
            "raise the flag to confirm"
        )
    by_name = {lab.key: lab for lab in labels}
    headers = {"authorization": f"Bearer {ci_token}"} if ci_token else {}
    results: dict[str, InvoiceOutcome] = {}
    started = time.monotonic()
    with httpx.Client(base_url=base_url, headers=headers, timeout=60) as http:
        names = list(by_name)
        for i in range(0, len(names), MAX_FILES_PER_BATCH):
            batch_id = http.post("/v1/batches").raise_for_status().json()["batchId"]
            for name in names[i : i + MAX_FILES_PER_BATCH]:
                lab = by_name[name]
                pdf = split_dir / "docs" / lab.case_id / (lab.doc_file or "invoice_1.pdf")
                body = (
                    pdf.read_bytes()
                    if pdf.exists() or not placeholder_pdfs
                    else b"%PDF-1.4 placeholder"
                )
                http.put(
                    f"/v1/batches/{batch_id}/files",
                    content=body,
                    headers={"content-type": "application/pdf", "x-filename": name},
                ).raise_for_status()
            http.post(f"/v1/batches/{batch_id}/start").raise_for_status()
            while http.get(f"/v1/batches/{batch_id}").raise_for_status().json()["status"] != "done":
                if time.monotonic() - started > timeout_seconds:
                    raise SystemExit(f"batch {batch_id} not done after {timeout_seconds:.0f}s")
                time.sleep(poll_seconds)
            items = http.get(f"/v1/batches/{batch_id}/invoices").raise_for_status().json()["items"]
            for item in items:
                detail = http.get(f"/v1/invoices/{item['id']}").raise_for_status().json()
                lab = by_name.get(item["filename"])
                if lab:
                    results[lab.key] = _outcome(detail)
    metrics = score(labels, results)
    gates = [v for v in metrics["gates"].values() if v is not None]
    return {
        "split": split_dir.name,
        "sha": _git_sha(),
        "at": datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ"),
        "cases": len(labels),
        "metrics": metrics,
        "gates_passed": all(gates) and len(gates) == len(metrics["gates"]),
    }


def markdown(report: dict[str, Any]) -> str:
    m = report["metrics"]
    rows = ["| Metric | Value | Gate |", "| --- | --- | --- |"]
    for name in (
        "false_approval_rate",
        "exception_recall",
        "exception_precision",
        "route_accuracy",
        "field_accuracy",
        "grounded_rate",
        "line_match_f1",
        "min_recall_by_code",
    ):
        v = m[name]
        gate = m["gates"].get(name)
        rows.append(
            f"| {name} | {'n/a' if v is None else f'{v:.3f}'} | "
            f"{'n/a' if gate is None else ('pass' if gate else 'FAIL')} |"
        )
    head = f"# Eval {report['split']} @ {report['sha']}: {m['invoices']} invoices, "
    head += f"{m['problem_invoices']} with a problem\n\n"
    return head + "\n".join(rows) + "\n"
