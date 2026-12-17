import json
import re
from pathlib import Path

from datagen.inject import CODE_OF

from datagen import policy

FIXTURE_DIR = Path(__file__).resolve().parents[2] / "apps" / "api" / "config" / "policy"
CLAUSE = re.compile(r"^### (AP-(\d+)\.(\d+)) (.+)$", re.M)


def clauses(md: str) -> list[tuple[str, str, str]]:
    """(id, title, body) for every `### AP-N.M Title` heading."""
    heads = list(CLAUSE.finditer(md))
    out = []
    for k, m in enumerate(heads):
        end = heads[k + 1].start() if k + 1 < len(heads) else len(md)
        body = re.split(r"^#{1,2} ", md[m.end() : end], maxsplit=1, flags=re.M)[0]
        out.append((m.group(1), m.group(4), body.strip()))
    return out


MD = policy.policy_markdown()
POLICY = policy.policy_json()


def test_json_values_equal_the_prd_defaults():
    assert POLICY == {
        "version": "2026-12-01",
        "priceTolerancePct": {"value": 2, "source": "AP-4.2"},
        "qtyOverReceivedMilli": {"value": 0, "source": "AP-4.3"},
        "taxRoundingPaise": {"value": 100, "source": "AP-5.1"},
        "duplicateWindowDays": {"value": 30, "source": "AP-6.1"},
        "receiptHoldDays": {"value": 15, "source": "AP-7.3"},
        "approvalMatrix": {
            "source": "AP-7.1",
            "tiers": [
                {"role": "clerk", "maxPaise": 10_000_000},
                {"role": "manager", "maxPaise": 100_000_000},
                {"role": "cfo", "maxPaise": None},
            ],
        },
        "bankChangeMinRole": {"value": "manager", "source": "AP-8.2"},
        "autoApproveBelowPaise": {"value": 0, "source": "AP-7.4"},
    }


def _sources(p: dict) -> set[str]:
    out = {v["source"] for v in p.values() if isinstance(v, dict) and "source" in v}
    return out


def test_every_json_rule_source_is_a_clause_in_the_markdown():
    ids = {c[0] for c in clauses(MD)}
    assert _sources(POLICY) == {
        "AP-4.2",
        "AP-4.3",
        "AP-5.1",
        "AP-6.1",
        "AP-7.1",
        "AP-7.3",
        "AP-7.4",
        "AP-8.2",
    }
    assert _sources(POLICY) <= ids


def test_clause_ids_are_unique_stable_and_ordered():
    found = clauses(MD)
    ids = [c[0] for c in found]
    assert len(ids) == len(set(ids))
    nums = [tuple(int(x) for x in i[3:].split(".")) for i in ids]
    assert nums == sorted(nums)
    # Pinned: later tickets cite these ids, so they must never be renumbered.
    assert {"AP-4.2", "AP-4.3", "AP-5.1", "AP-6.1", "AP-7.1", "AP-7.3", "AP-7.4", "AP-8.2"} <= set(
        ids
    )


def test_each_clause_is_its_own_heading_with_text_and_a_section_heading_above_it():
    found = clauses(MD)
    assert all(body for _, _, body in found)
    sections = re.findall(r"^## (\d+)\. (.+)$", MD, re.M)
    assert [int(n) for n, _ in sections] == sorted({int(c[0][3:].split(".")[0]) for c in found})
    # A clause sits under the section with its number, and section headings carry no text.
    for m in re.finditer(r"^## (\d+)\. .+\n((?:.*\n)*?)(?=^## |\Z)", MD, re.M):
        first = re.match(r"\s*(###\s+AP-(\d+)\.)?", m.group(2))
        assert first and first.group(2) == m.group(1), f"section {m.group(1)} has loose text"
    for m in re.finditer(r"^## (\d+)\. .+$", MD, re.M):
        nxt = MD[m.end() :].lstrip("\n")
        assert nxt.startswith("### AP-"), f"section heading {m.group(0)!r} is followed by text"


def test_every_clause_fits_one_chunk_of_about_400_tokens():
    for cid, _, body in clauses(MD):
        assert len(body) / 4 <= 400, cid


def test_markdown_states_the_same_numbers_as_the_json():
    by_id = {cid: body for cid, _, body in clauses(MD)}
    assert "2%" in by_id["AP-4.2"]
    assert "zero" in by_id["AP-4.3"].lower()
    assert "₹1" in by_id["AP-5.1"] and "₹1,00" not in by_id["AP-5.1"]
    assert "30 days" in by_id["AP-6.1"]
    assert "₹1,00,000" in by_id["AP-7.1"] and "₹10,00,000" in by_id["AP-7.1"]
    assert "manager" in by_id["AP-8.2"].lower() and "call-back" in by_id["AP-8.2"]
    assert f"{POLICY['receiptHoldDays']['value']} days" in by_id["AP-7.3"]
    assert "no invoice is approved automatically" in by_id["AP-7.4"].lower()


def test_every_exception_code_a_generator_can_force_is_explained_in_a_clause():
    bodies = [body for _, _, body in clauses(MD)]
    for code in {c for c in CODE_OF.values() if c} | {"FIELD_UNVERIFIED"}:
        assert any(f"`{code}`" in b for b in bodies), code


def test_block_and_review_codes_match_the_prd_catalogue():
    body = {cid: b for cid, _, b in clauses(MD)}["AP-7.2"]
    block, review = body.split("Review")[0], body.split("Review")[1]
    blocks = [
        "GSTIN_INVALID",
        "VENDOR_MISMATCH",
        "NO_PO",
        "TAX_TYPE_MISMATCH",
        "TAX_MATH_ERROR",
        "QTY_OVER_RECEIVED",
        "QTY_OVER_ORDERED",
        "DUPLICATE_INVOICE",
        "BANK_CHANGED",
    ]
    for code in blocks:
        assert code in block and code not in review, code
    for code in (
        "PRICE_VARIANCE",
        "GST_RATE_INVALID",
        "UNMATCHED_LINE",
        "NO_RECEIPT",
        "FIELD_UNVERIFIED",
    ):
        assert code in review and code not in block, code


def test_the_committed_copy_is_current():
    """`uv run python -m datagen.policy --write` refreshes apps/api/config/policy/."""
    assert (FIXTURE_DIR / "ap_policy.md").read_text() == MD
    assert json.loads((FIXTURE_DIR / "ap_policy.json").read_text()) == POLICY
    assert (FIXTURE_DIR / "ap_policy.json").read_text() == policy.policy_json_text()


def test_the_policy_is_synthetic_and_says_so():
    assert "synthetic" in MD.lower()
