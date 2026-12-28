"""Labels in, Goals metrics out. Pure functions: no network, no files except `load_labels`."""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# Gates from the PRD Goals table. `None` means the metric only reports.
GATES: dict[str, tuple[str, float]] = {
    "false_approval_rate": ("<=", 0.0),
    "exception_recall": (">=", 0.95),
    "min_recall_by_code": (">=", 0.85),
    "exception_precision": (">=", 0.85),
    "field_accuracy": (">=", 0.97),
    "grounded_rate": (">=", 1.0),
    "line_match_f1": (">=", 0.95),
}


@dataclass(frozen=True)
class CaseLabel:
    case_id: str
    route: str
    codes: frozenset[str]
    fields: Mapping[str, Any] = field(default_factory=dict)
    line_matches: frozenset[tuple[int, int]] = frozenset()
    doc_file: str | None = None

    @property
    def key(self) -> str:
        """Matches the upload name `{caseId}__{docFile}`; a case can hold several invoices."""
        return self.case_id if self.doc_file is None else f"{self.case_id}__{self.doc_file}"

    @property
    def is_problem(self) -> bool:
        return bool(self.codes)


@dataclass(frozen=True)
class InvoiceOutcome:
    status: str
    codes: frozenset[str] = frozenset()
    fields: Mapping[str, Any] = field(default_factory=dict)
    line_matches: frozenset[tuple[int, int]] = frozenset()
    grounded: int = 0
    cited: int = 0
    invoice_id: str | None = None
    prompt_version: str | None = None


# API header key -> label key. The API names are camelCase and its values are normalised; the labels
# carry the snake_case names and the text as printed on the invoice.
API_TO_LABEL_FIELD = {
    "invoiceNumber": "invoice_number",
    "invoiceDate": "invoice_date",
    "poNumber": "po_number",
    "supplierName": "supplier_name",
    "supplierGstin": "supplier_gstin",
    "buyerGstin": "buyer_gstin",
    "placeOfSupply": "place_of_supply",
    "bankAccount": "bank_account",
    "ifsc": "ifsc",
    "taxableTotal": "taxable_paise",
    "cgstTotal": "cgst_paise",
    "sgstTotal": "sgst_paise",
    "igstTotal": "igst_paise",
    "grandTotal": "total_paise",
}
_TAX_FIELDS = {"cgst_paise", "sgst_paise", "igst_paise"}


def canon_field(key: str, value: Any) -> Any:
    """One comparable form per field: the invoice-number rule of core, upper case without spaces,
    integer paise. A tax head that is absent on the invoice counts as 0."""
    if value is None:
        return 0 if key in _TAX_FIELDS else None
    if key.endswith("_paise"):
        return int(value)
    text = "".join(str(value).split()).upper()
    if key == "invoice_number":
        tokens = re.findall(r"[A-Z]+|\d+", text)
        out, prev_digits = "", False
        for t in tokens:
            digits = t[0].isdigit()
            if digits and prev_digits:
                out += "-"
            out += re.sub(r"^0+(?=\d)", "", t) if digits else t
            prev_digits = digits
        return out
    return text


def load_labels(split_dir: Path) -> list[CaseLabel]:
    """One `CaseLabel` per generated invoice (every case has one invoice today)."""
    out: list[CaseLabel] = []
    for path in sorted((split_dir / "labels").glob("*.json")):
        data = json.loads(path.read_text())
        for inv in data["invoices"]:
            lines = inv.get("lines", [])
            out.append(
                CaseLabel(
                    case_id=data["caseId"],
                    doc_file=inv["docFile"],
                    route=inv["expectedRoute"],
                    codes=frozenset(e["code"] for e in inv["expectedExceptions"]),
                    fields=inv.get("fields", {}),
                    line_matches=frozenset(
                        (ln["lineNo"], ln["poLineNo"]) for ln in lines if ln.get("poLineNo")
                    ),
                )
            )
    return out


def _ratio(num: int | float, den: int | float) -> float | None:
    return None if den == 0 else num / den


def score(labels: Sequence[CaseLabel], results: Mapping[str, InvoiceOutcome]) -> dict[str, Any]:
    """A case with no result counts as a miss, never a skip; see `missing_results`."""
    missing = [lab.key for lab in labels if lab.key not in results]
    empty = InvoiceOutcome(status="missing")
    got = {lab.key: results.get(lab.key, empty) for lab in labels}

    problems = [lab for lab in labels if lab.is_problem]
    false_approvals = [lab.key for lab in problems if got[lab.key].status == "ready"]

    labelled = sum(len(lab.codes) for lab in labels)
    hit = sum(len(lab.codes & got[lab.key].codes) for lab in labels)
    detected = sum(len(got[lab.key].codes) for lab in labels)

    by_code: dict[str, list[int]] = {}
    for lab in labels:
        for code in lab.codes:
            tally = by_code.setdefault(code, [0, 0])
            tally[1] += 1
            tally[0] += code in got[lab.key].codes
    recall_by_code = {c: t[0] / t[1] for c, t in sorted(by_code.items())}
    # Precision per code: detections of the code that a label confirms, over all detections of it.
    detected_by_code: dict[str, list[int]] = {}
    for lab in labels:
        for code in got[lab.key].codes:
            tally = detected_by_code.setdefault(code, [0, 0])
            tally[1] += 1
            tally[0] += code in lab.codes
    precision_by_code = {c: t[0] / t[1] for c, t in sorted(detected_by_code.items())}

    field_total = sum(len(lab.fields) for lab in labels)
    field_ok = sum(
        1
        for lab in labels
        for k, v in lab.fields.items()
        if canon_field(k, got[lab.key].fields.get(k)) == canon_field(k, v)
    )

    tp = sum(len(lab.line_matches & got[lab.key].line_matches) for lab in labels)
    predicted = sum(len(got[lab.key].line_matches) for lab in labels)
    expected = sum(len(lab.line_matches) for lab in labels)
    precision, recall = _ratio(tp, predicted), _ratio(tp, expected)
    f1 = (
        None if not expected else (0.0 if not tp else 2 * precision * recall / (precision + recall))
    )  # type: ignore[operator]

    ready = [got[lab.key] for lab in labels if got[lab.key].status == "ready"]
    metrics: dict[str, Any] = {
        "invoices": len(labels),
        "problem_invoices": len(problems),
        "missing_results": len(missing),
        "false_approval_rate": _ratio(len(false_approvals), len(problems)),
        "false_approval_cases": false_approvals,
        "false_approvals_per_invoice": _ratio(len(false_approvals), len(labels)),
        "exception_recall": _ratio(hit, labelled),
        "exception_precision": _ratio(hit, detected) if detected else (0.0 if labelled else None),
        "recall_by_code": recall_by_code,
        "precision_by_code": precision_by_code,
        "min_recall_by_code": min(recall_by_code.values()) if recall_by_code else None,
        "route_accuracy": _ratio(
            sum(got[lab.key].status == lab.route for lab in labels), len(labels)
        ),
        "field_accuracy": _ratio(field_ok, field_total),
        "line_match_f1": f1,
        "grounded_rate": _ratio(sum(r.grounded for r in ready), sum(r.cited for r in ready)),
    }
    metrics["gates"] = {
        name: _passes(metrics[name], op, bound) for name, (op, bound) in GATES.items()
    }
    return metrics


def _passes(value: float | None, op: str, bound: float) -> bool | None:
    if value is None:
        return None
    return value <= bound if op == "<=" else value >= bound


def case_results(
    labels: Sequence[CaseLabel], results: Mapping[str, InvoiceOutcome]
) -> list[dict[str, Any]]:
    """One row per labelled invoice: the label, what the API did, and whether they agree."""
    out: list[dict[str, Any]] = []
    for lab in labels:
        got = results.get(lab.key)
        actual_status = got.status if got else "missing"
        actual_codes = sorted(got.codes) if got else []
        out.append(
            {
                "caseId": lab.key,
                "invoiceId": got.invoice_id if got else None,
                "expected": {"status": lab.route, "codes": sorted(lab.codes)},
                "actual": {"status": actual_status, "codes": actual_codes},
                "passed": actual_status == lab.route and actual_codes == sorted(lab.codes),
            }
        )
    return out
