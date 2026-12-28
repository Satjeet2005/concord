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


def test_report_carries_case_results_and_builds_the_api_body(tmp_path):
    from evals.runner import to_api_body

    split = make_split(tmp_path, n_problem=1, n_clean=1)
    with serve_stub() as url:
        report = run(split, base_url=url, ci_token="t", poll_seconds=0.01, timeout_seconds=10)
    assert len(report["case_results"]) == 2
    body = to_api_body(report)
    assert body["split"] == "dev" and body["gitSha"] == report["sha"]
    assert set(body["metrics"]) >= {"false_approval_rate", "exception_recall", "line_match_f1"}
    assert [c["caseId"] for c in body["cases"]] == [c["caseId"] for c in report["case_results"]]
    assert body["recallByCode"] == report["metrics"]["recall_by_code"]


def test_post_report_sends_the_ci_token_and_returns_the_id(monkeypatch):
    import httpx

    from evals import runner

    seen = {}

    def fake_post(url, json=None, headers=None, timeout=None):
        seen.update(url=url, json=json, headers=headers)
        return httpx.Response(201, json={"id": "ev_1"}, request=httpx.Request("POST", url))

    monkeypatch.setattr(runner.httpx, "post", fake_post)
    report = {"sha": "abc", "split": "dev", "metrics": {"recall_by_code": {}}, "case_results": []}
    assert runner.post_report(report, "http://x/", "tok") == "ev_1"
    assert seen["url"] == "http://x/v1/eval-runs"
    assert seen["headers"] == {"authorization": "Bearer tok"}
    assert seen["json"]["gitSha"] == "abc"


def test_batch_size_splits_a_run_into_sequential_batches(tmp_path, monkeypatch):
    import httpx

    posts: list[str] = []
    real = httpx.Client.post

    def spy(self, url, *a, **kw):
        posts.append(str(url))
        return real(self, url, *a, **kw)

    monkeypatch.setattr(httpx.Client, "post", spy)
    split = make_split(tmp_path, n_problem=2, n_clean=3)
    with serve_stub() as url:
        report = run(
            split, base_url=url, ci_token="t", poll_seconds=0.01, timeout_seconds=10, batch_size=2
        )
    assert posts.count("/v1/batches") == 3
    assert report["metrics"]["invoices"] == 5
    assert report["metrics"]["missing_results"] == 0


def test_cap_is_enforced_from_the_probe_and_a_partial_report_lists_what_was_scored(tmp_path):
    split = make_split(tmp_path, n_problem=2, n_clean=4)
    calls = {"n": 0}

    def probe():
        calls["n"] += 1
        return 100 + (calls["n"] - 1) * 6  # six requests per batch of two

    with serve_stub() as url:
        report = run(
            split,
            base_url=url,
            ci_token="t",
            poll_seconds=0.01,
            timeout_seconds=10,
            batch_size=2,
            max_requests=14,
            requests_per_case=0,
            request_probe=probe,
            worst_per_invoice=3,
        )
    r = report["requests"]
    assert r["stopped"] and "above --max-requests 14" in r["stopped"]
    assert len(r["scored_invoices"]) == 2 and len(r["skipped_invoices"]) == 4
    assert report["metrics"]["invoices"] == 2
    assert r["used"] is not None


def test_a_run_inside_the_cap_is_complete(tmp_path):
    split = make_split(tmp_path, n_problem=1, n_clean=3)
    with serve_stub() as url:
        report = run(
            split,
            base_url=url,
            ci_token="t",
            poll_seconds=0.01,
            timeout_seconds=10,
            batch_size=2,
            max_requests=100,
            requests_per_case=0,
            request_probe=lambda: 5,
        )
    assert report["requests"]["stopped"] is None
    assert report["requests"]["skipped_invoices"] == []


def test_a_probe_failure_stops_cleanly_with_a_partial_report(tmp_path):
    from evals.runner import ProbeError

    split = make_split(tmp_path, n_problem=1, n_clean=3)
    calls = {"n": 0}

    def probe():
        calls["n"] += 1
        if calls["n"] >= 3:
            raise ProbeError("network")
        return 10

    with serve_stub() as url:
        report = run(
            split,
            base_url=url,
            ci_token="t",
            poll_seconds=0.01,
            timeout_seconds=10,
            batch_size=2,
            max_requests=100,
            requests_per_case=0,
            request_probe=probe,
        )
    r = report["requests"]
    assert "cannot be checked" in r["stopped"]
    assert len(r["scored_invoices"]) == 2 and len(r["skipped_invoices"]) == 2


def test_score_batches_scores_finished_batches_and_sends_nothing(tmp_path, monkeypatch):
    import httpx

    ids: list[str] = []
    real = httpx.Client.post

    def spy(self, url, *a, **kw):
        res = real(self, url, *a, **kw)
        if str(url) == "/v1/batches":
            ids.append(res.json()["batchId"])
        return res

    split = make_split(tmp_path, n_problem=1, n_clean=3)
    monkeypatch.setattr(httpx.Client, "post", spy)
    with serve_stub() as url:
        run(split, base_url=url, ci_token="t", poll_seconds=0.01, timeout_seconds=10, batch_size=2)
        monkeypatch.setattr(
            httpx.Client, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("sent"))
        )
        report = run(split, base_url=url, ci_token="t", existing_batches=ids[:1])
    assert report["metrics"]["invoices"] == 2
    assert len(report["requests"]["skipped_invoices"]) == 2


def test_results_are_saved_after_every_batch_and_a_resume_skips_scored_invoices(tmp_path):
    from evals.runner import ProbeError

    split = make_split(tmp_path, n_problem=1, n_clean=5)
    state = tmp_path / "state.json"
    calls = {"n": 0}

    def flaky(batches_before_failure):
        def probe():
            calls["n"] += 1
            if calls["n"] > 1 + batches_before_failure:
                raise ProbeError("network")
            return 0

        return probe

    with serve_stub() as url:
        first = run(
            split,
            base_url=url,
            ci_token="t",
            poll_seconds=0.01,
            timeout_seconds=10,
            batch_size=2,
            max_requests=100,
            requests_per_case=0,
            request_probe=flaky(2),
            state_path=state,
        )
        assert len(first["requests"]["scored_invoices"]) == 4
        assert len(json.loads(state.read_text())["results"]) == 4
        second = run(
            split,
            base_url=url,
            ci_token="t",
            poll_seconds=0.01,
            timeout_seconds=10,
            batch_size=2,
            max_requests=100,
            requests_per_case=0,
            state_path=state,
            resume=True,
        )
    assert second["metrics"]["invoices"] == 6
    assert second["requests"]["skipped_invoices"] == []
    assert len(json.loads(state.read_text())["results"]) == 6


def test_field_scoring_maps_api_names_and_compares_canonical_values():
    from evals.metrics import canon_field
    from evals.runner import _outcome

    detail = {
        "status": "ready",
        "header": {
            "invoiceNumber": {"norm": "INV26-27-184", "grounded": True},
            "igstTotal": {"norm": 492120, "grounded": True},
            "cgstTotal": {"norm": None, "grounded": False},
            "supplierGstin": {"norm": "19KLTCB8118U1ZI", "grounded": True},
        },
    }
    f = _outcome(detail).fields
    assert canon_field("invoice_number", f["invoice_number"]) == canon_field(
        "invoice_number", "INV/26-27/0184"
    )
    assert f["igst_paise"] == 492120
    assert canon_field("cgst_paise", f["cgst_paise"]) == canon_field("cgst_paise", 0)
    assert canon_field("supplier_gstin", " 19kltcb8118u1zi ") == f["supplier_gstin"]
    assert canon_field("taxable_paise", None) is None


def test_the_estimate_guard_counts_only_unscored_invoices_on_resume(tmp_path):
    split = make_split(tmp_path, n_problem=1, n_clean=5)
    state = tmp_path / "state.json"
    with serve_stub() as url:
        run(
            split,
            base_url=url,
            ci_token="t",
            poll_seconds=0.01,
            batch_size=2,
            slice_n=4,
            requests_per_case=0,
            state_path=state,
        )
        report = run(
            split,
            base_url=url,
            ci_token="t",
            poll_seconds=0.01,
            batch_size=2,
            requests_per_case=3,
            max_requests=6,
            state_path=state,
            resume=True,
        )
    assert report["metrics"]["invoices"] == 6
    assert report["requests"]["estimate"] == 6
