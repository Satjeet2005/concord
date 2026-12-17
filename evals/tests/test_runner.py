import json
from pathlib import Path

from evals.runner import run
from evals.stub import serve_stub


def make_split(root: Path, n_problem: int, n_clean: int) -> Path:
    base = root / "dev"
    (base / "labels").mkdir(parents=True)
    k = 0
    for problem in [True] * n_problem + [False] * n_clean:
        k += 1
        cid = f"c_{k:04d}"
        inv = {
            "docFile": "invoice_1.pdf",
            "fields": {},
            "lines": [],
            "expectedExceptions": [{"code": "NO_PO", "subject": "invoice"}] if problem else [],
            "expectedRoute": "exception" if problem else "ready",
        }
        (base / "labels" / f"{cid}.json").write_text(json.dumps({"caseId": cid, "invoices": [inv]}))
        (base / "docs" / cid).mkdir(parents=True)
        (base / "docs" / cid / "invoice_1.pdf").write_bytes(b"%PDF-1.4 stub")
    return base


def test_runner_scores_an_everything_ready_stub(tmp_path):
    split = make_split(tmp_path, n_problem=3, n_clean=5)
    with serve_stub() as url:
        report = run(split, base_url=url, ci_token="t", poll_seconds=0.01, timeout_seconds=10)
    m = report["metrics"]
    assert m["invoices"] == 8
    assert m["false_approval_rate"] == 1.0
    assert m["false_approvals_per_invoice"] == 3 / 8
    assert report["gates_passed"] is False
    assert m["missing_results"] == 0


def test_runner_honours_slice(tmp_path):
    split = make_split(tmp_path, n_problem=2, n_clean=2)
    with serve_stub() as url:
        report = run(
            split, base_url=url, ci_token="t", slice_n=3, poll_seconds=0.01, timeout_seconds=10
        )
    assert report["metrics"]["invoices"] == 3


def test_runner_refuses_to_run_past_the_request_budget(tmp_path):
    split = make_split(tmp_path, n_problem=1, n_clean=1)
    with serve_stub() as url:
        try:
            run(split, base_url=url, ci_token="t", max_requests=1, requests_per_case=2)
        except SystemExit as e:
            assert "max-requests" in str(e)
        else:
            raise AssertionError("expected SystemExit")


def test_stub_run_works_on_a_split_generated_without_pdfs(tmp_path):
    split = make_split(tmp_path, n_problem=1, n_clean=1)
    for pdf in split.glob("docs/*/invoice_1.pdf"):
        pdf.unlink()
    with serve_stub() as url:
        report = run(split, base_url=url, poll_seconds=0.01, placeholder_pdfs=True)
    assert report["metrics"]["invoices"] == 2
