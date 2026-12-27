from evals.metrics import CaseLabel, InvoiceOutcome, load_labels, score


def label(case_id: str, codes: list[str], route: str) -> CaseLabel:
    return CaseLabel(
        case_id=case_id,
        route=route,
        codes=frozenset(codes),
        fields={"invoice_number": "A1", "total_paise": 100},
        line_matches=frozenset({(1, 1)}),
    )


def outcome(status: str, codes: list[str] | None = None) -> InvoiceOutcome:
    return InvoiceOutcome(status=status, codes=frozenset(codes or []))


def test_false_approval_counts_problem_invoices_routed_ready():
    labels = [
        label("c1", [], "ready"),
        label("c2", ["NO_PO"], "exception"),
        label("c3", ["NO_PO"], "exception"),
    ]
    results = {
        "c1": outcome("ready"),
        "c2": outcome("ready"),
        "c3": outcome("exception", ["NO_PO"]),
    }
    m = score(labels, results)
    assert m["false_approval_rate"] == 0.5
    assert m["problem_invoices"] == 2


def test_everything_ready_stub_scores_the_problem_share():
    labels = [
        label("c1", [], "ready"),
        label("c2", ["A"], "exception"),
        label("c3", ["B"], "on_hold"),
        label("c4", [], "ready"),
    ]
    results = {c.case_id: outcome("ready") for c in labels}
    m = score(labels, results)
    # The Goals definition divides by invoices WITH a problem, so an all-ready stub scores 1.0.
    assert m["false_approval_rate"] == 1.0
    # The T-09 check ("the split's share of problem invoices") is this one: all invoices.
    assert m["false_approvals_per_invoice"] == m["problem_invoices"] / m["invoices"] == 0.5
    assert m["exception_recall"] == 0.0
    assert m["gates"]["false_approval_rate"] is False


def test_recall_and_precision_are_per_pair_and_per_code():
    labels = [label("c1", ["A", "B"], "exception"), label("c2", ["A"], "exception")]
    results = {"c1": outcome("exception", ["A", "X"]), "c2": outcome("exception", ["A"])}
    m = score(labels, results)
    assert m["exception_recall"] == 2 / 3
    assert m["exception_precision"] == 2 / 3
    assert m["recall_by_code"] == {"A": 1.0, "B": 0.0}


def test_missing_result_counts_as_a_miss_not_a_skip():
    labels = [label("c1", ["A"], "exception")]
    m = score(labels, {})
    assert m["exception_recall"] == 0.0
    assert m["missing_results"] == 1


def test_route_accuracy():
    labels = [label("c1", [], "ready"), label("c2", ["A"], "exception")]
    results = {"c1": outcome("ready"), "c2": outcome("ready")}
    assert score(labels, results)["route_accuracy"] == 0.5


def test_perfect_run_passes_the_exception_gates():
    labels = [label("c1", [], "ready"), label("c2", ["A"], "exception")]
    results = {"c1": outcome("ready"), "c2": outcome("exception", ["A"])}
    m = score(labels, results)
    assert m["false_approval_rate"] == 0.0
    assert m["gates"]["false_approval_rate"] is True
    assert m["gates"]["exception_recall"] is True


def test_metric_without_denominator_is_none_not_zero():
    m = score([label("c1", [], "ready")], {"c1": outcome("ready")})
    assert m["false_approval_rate"] is None
    assert m["exception_recall"] is None


def test_load_labels_reads_generated_files(tmp_path):
    d = tmp_path / "labels"
    d.mkdir()
    (d / "c_0001.json").write_text(
        '{"caseId":"c_0001","invoices":[{"docFile":"invoice_1.pdf","fields":{"invoice_number":"A"},'
        '"lines":[{"lineNo":1,"poLineNo":2}],"expectedExceptions":[{"code":"NO_PO","subject":"invoice"}],'
        '"expectedRoute":"exception"}]}'
    )
    (lab,) = load_labels(tmp_path)
    assert lab.case_id == "c_0001" and lab.route == "exception"
    assert lab.codes == frozenset({"NO_PO"}) and lab.line_matches == frozenset({(1, 2)})


def test_precision_by_code_and_case_results():
    from evals.metrics import CaseLabel, InvoiceOutcome, case_results, score

    labels = [
        CaseLabel("c1", "exception", frozenset({"NO_PO"}), doc_file="a.pdf"),
        CaseLabel("c2", "ready", frozenset(), doc_file="a.pdf"),
        CaseLabel("c3", "exception", frozenset({"NO_PO", "NO_RECEIPT"}), doc_file="a.pdf"),
    ]
    results = {
        "c1__a.pdf": InvoiceOutcome("exception", frozenset({"NO_PO"}), invoice_id="inv_1"),
        "c2__a.pdf": InvoiceOutcome("exception", frozenset({"NO_PO"}), invoice_id="inv_2"),
        "c3__a.pdf": InvoiceOutcome("exception", frozenset({"NO_PO"}), invoice_id="inv_3"),
    }
    m = score(labels, results)
    # NO_PO detected three times, confirmed twice
    assert m["precision_by_code"] == {"NO_PO": 2 / 3}
    rows = {r["caseId"]: r for r in case_results(labels, results)}
    assert rows["c1__a.pdf"] == {
        "caseId": "c1__a.pdf",
        "invoiceId": "inv_1",
        "expected": {"status": "exception", "codes": ["NO_PO"]},
        "actual": {"status": "exception", "codes": ["NO_PO"]},
        "passed": True,
    }
    assert rows["c2__a.pdf"]["passed"] is False  # a false alarm on a clean invoice
    assert rows["c3__a.pdf"]["passed"] is False  # one code missed
    missing = case_results(labels[:1], {})[0]
    assert missing["actual"] == {"status": "missing", "codes": []} and missing["invoiceId"] is None
