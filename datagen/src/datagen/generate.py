"""Writes datagen/out/{split}/: masters, documents, labels and a manifest.

Deterministic from the seed.
"""

import json
from pathlib import Path
from typing import Any

from .catalogue import generate_catalogue
from .contracts import contract_markdown
from .inject import build_dataset
from .labels import label_text
from .masters import build_masters
from .plan import CasePlan
from .policy import policy_json_text, policy_markdown
from .render import grn_html, invoice_html, po_html, render_pdf
from .vendors import generate_vendors

GENERATOR_VERSION = "0.3.2"


def _dump(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n")


def _render_case(plan: CasePlan, docs: Path) -> None:
    case_dir = docs / plan.case_id
    case_dir.mkdir(parents=True, exist_ok=True)
    (case_dir / "po.pdf").write_bytes(render_pdf(po_html(plan)))
    for k, grn in enumerate(plan.grns, start=1):
        (case_dir / f"grn_{k}.pdf").write_bytes(render_pdf(grn_html(plan, grn)))
    for inv in plan.invoices:
        (case_dir / inv.doc_file).write_bytes(render_pdf(invoice_html(plan, inv)))


def generate(seed: int, out: Path, *, render_pdfs: bool = True, limit: int | None = None) -> None:
    vendors = generate_vendors(seed)
    catalogue = generate_catalogue(seed)
    plans = build_dataset(seed, vendors, catalogue)
    for split in ("dev", "test"):
        split_plans = [p for p in plans if p.split == split]
        base = out / split
        masters = build_masters(split_plans, vendors)
        for name, rows in masters.items():
            _dump(base / "masters" / f"{name}.json", rows)
        for p in split_plans:
            (base / "labels").mkdir(parents=True, exist_ok=True)
            (base / "labels" / f"{p.case_id}.json").write_text(label_text(p))
        # RAG corpus: the same policy for both splits, and one contract per vendor.
        (base / "policy").mkdir(parents=True, exist_ok=True)
        (base / "policy" / "ap_policy.md").write_text(policy_markdown())
        (base / "policy" / "ap_policy.json").write_text(policy_json_text())
        (base / "contracts").mkdir(parents=True, exist_ok=True)
        for v in vendors:
            (base / "contracts" / f"{v['id']}.md").write_text(contract_markdown(seed, v, catalogue))
        _dump(
            base / "manifest.json",
            {
                "seed": seed,
                "generator_version": GENERATOR_VERSION,
                "split": split,
                "counts": {
                    "vendors": len(masters["vendors"]),
                    "purchase_orders": len(masters["purchase_orders"]),
                    "po_lines": sum(len(r["lines"]) for r in masters["purchase_orders"]),
                    "grns": len(masters["grns"]),
                    "grn_lines": sum(len(r["lines"]) for r in masters["grns"]),
                    "invoices": sum(len(p.invoices) for p in split_plans),
                    "contracts": len(vendors),
                },
                "cases": [
                    {
                        "caseId": p.case_id,
                        "layout": p.layout,
                        "grns": len(p.grns),
                        "invoices": len(p.invoices),
                        "injections": [i["type"] for i in p.injections],
                    }
                    for p in split_plans
                ],
            },
        )
        if render_pdfs:
            todo = split_plans if limit is None else split_plans[:limit]
            for p in todo:
                _render_case(p, base / "docs")
