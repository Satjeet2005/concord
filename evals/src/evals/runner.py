"""Drive an API with a generated split, fetch what it decided, and score it against the labels."""

from __future__ import annotations

import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from .metrics import CaseLabel, InvoiceOutcome, case_results, load_labels, score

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
        invoice_id=detail.get("id"),
        prompt_version=detail.get("promptVersion"),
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
    batch_size: int = MAX_FILES_PER_BATCH,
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
    with httpx.Client(base_url=base_url, headers=headers, timeout=60) as http:
        names = list(by_name)
        # Small batches, one after another, keep a fresh run under the provider's per-minute limit.
        size = max(1, min(batch_size, MAX_FILES_PER_BATCH))
        for i in range(0, len(names), size):
            # The timeout is per batch, so a long run is not cut off.
            batch_started = time.monotonic()
            batch_id = http.post("/v1/batches").raise_for_status().json()["batchId"]
            for name in names[i : i + size]:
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
                if time.monotonic() - batch_started > timeout_seconds:
                    raise SystemExit(f"batch {batch_id} not done after {timeout_seconds:.0f}s")
                time.sleep(poll_seconds)
            items = http.get(f"/v1/batches/{batch_id}/invoices").raise_for_status().json()["items"]
            for item in items:
                detail = http.get(f"/v1/invoices/{item['id']}").raise_for_status().json()
                lab = by_name.get(item["filename"])
                if lab:
                    results[lab.key] = _outcome(detail)
    metrics = score(labels, results)
    versions = [r.prompt_version for r in results.values() if r.prompt_version]
    gates = [v for v in metrics["gates"].values() if v is not None]
    return {
        "split": split_dir.name,
        "sha": _git_sha(),
        "at": datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ"),
        "cases": len(labels),
        "prompt_version": max(set(versions), key=versions.count) if versions else None,
        "case_results": case_results(labels, results),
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


# Report metric names the API shows; anything else in `metrics` is ignored by `to_api_body`.
_API_METRICS = (
    "false_approval_rate",
    "exception_recall",
    "min_recall_by_code",
    "exception_precision",
    "field_accuracy",
    "grounded_rate",
    "line_match_f1",
    "route_accuracy",
)


def to_api_body(report: dict[str, Any]) -> dict[str, Any]:
    """The body of `POST /v1/eval-runs` from a runner report."""
    m = report["metrics"]
    return {
        "gitSha": report["sha"],
        "split": report["split"],
        "promptVersion": report.get("prompt_version"),
        "metrics": {k: m.get(k) for k in _API_METRICS},
        "recallByCode": m.get("recall_by_code", {}),
        "precisionByCode": m.get("precision_by_code", {}),
        "cases": report.get("case_results", []),
    }


def post_report(report: dict[str, Any], base_url: str, ci_token: str) -> str:
    """Posts the report to the API and returns the run id."""
    r = httpx.post(
        f"{base_url.rstrip('/')}/v1/eval-runs",
        json=to_api_body(report),
        headers={"authorization": f"Bearer {ci_token}"},
        timeout=60,
    )
    r.raise_for_status()
    return r.json()["id"]
