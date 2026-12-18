import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
from datagen.generate import generate

ROOT = Path(__file__).resolve().parents[2]


def read_labels(out: Path) -> dict[str, bytes]:
    return {p.name: p.read_bytes() for p in sorted(out.glob("*/labels/*.json"))}


def test_same_seed_gives_byte_identical_labels_masters_and_manifests(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    generate(42, a, render_pdfs=False)
    generate(42, b, render_pdfs=False)
    la, lb = read_labels(a), read_labels(b)
    assert len(la) == 200 and la == lb
    for rel in (
        "dev/manifest.json",
        "test/manifest.json",
        "dev/masters/purchase_orders.json",
        "test/masters/grns.json",
        "dev/masters/vendors.json",
    ):
        assert (a / rel).read_bytes() == (b / rel).read_bytes()


def test_a_different_seed_changes_the_labels(tmp_path):
    generate(42, tmp_path / "a", render_pdfs=False)
    generate(43, tmp_path / "b", render_pdfs=False)
    assert read_labels(tmp_path / "a") != read_labels(tmp_path / "b")


def test_layout_of_the_out_folder_follows_the_prd(tmp_path):
    generate(42, tmp_path, render_pdfs=False)
    for split, n in (("dev", 120), ("test", 80)):
        base = tmp_path / split
        assert len(list((base / "labels").glob("*.json"))) == n
        for name in ("vendors.json", "purchase_orders.json", "grns.json"):
            assert (base / "masters" / name).exists()
        m = json.loads((base / "manifest.json").read_text())
        assert m["seed"] == 42 and m["split"] == split and len(m["cases"]) == n
        assert m["counts"]["vendors"] == 40
        assert m["counts"]["purchase_orders"] == n
        assert m["counts"]["grns"] == len(json.loads((base / "masters" / "grns.json").read_text()))
        assert m["counts"]["invoices"] == sum(c["invoices"] for c in m["cases"])


def test_limit_renders_only_the_first_cases_with_pdfs(tmp_path):
    generate(42, tmp_path, render_pdfs=True, limit=3)
    pdfs = list(tmp_path.glob("*/docs/*/*.pdf"))
    assert pdfs and all(p.read_bytes().startswith(b"%PDF-") for p in pdfs)
    for split in ("dev", "test"):
        assert len({p.parent.name for p in tmp_path.glob(f"{split}/docs/*/*.pdf")}) == 3


@pytest.mark.full
def test_all_200_cases_render_with_a_text_layer(tmp_path):
    """The T-05 done-when check: every PDF has a text layer unpdf (the Worker's parser) can read."""
    if shutil.which("node") is None or not (ROOT / "node_modules/unpdf").exists():
        pytest.skip("needs node and `pnpm install` for unpdf")
    generate(42, tmp_path, render_pdfs=True)
    total = 0
    for split in ("dev", "test"):
        res = subprocess.run(
            ["node", str(ROOT / "scripts/check-text-layer.mjs"), str(tmp_path / split)],
            capture_output=True,
            text=True,
            check=False,
        )
        assert res.returncode == 0, res.stdout + res.stderr
        total += json.loads(res.stdout)["checked"]
    # T-16: the parse step finds every labelled header value of every dev invoice in its spans.
    env = {**os.environ, "DEV_SPLIT_DIR": str(tmp_path / "dev"), "REQUIRE_DEV_PDFS": "1"}
    res = subprocess.run(
        ["pnpm", "exec", "vitest", "run", "apps/api/test/parse-dataset.test.ts"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, res.stdout[-3000:] + res.stderr[-1000:]
    labels = read_labels(tmp_path)
    expected = (
        200
        + sum(  # one PO per case, plus its GRNs and invoices
            len(json.loads((tmp_path / s / "masters" / "grns.json").read_text()))
            for s in ("dev", "test")
        )
        + sum(len(json.loads(b)["invoices"]) for b in labels.values())
    )
    assert total == expected


def test_each_split_gets_the_policy_and_one_contract_per_vendor(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    generate(42, a, render_pdfs=False)
    generate(42, b, render_pdfs=False)
    for split in ("dev", "test"):
        base = a / split
        assert (base / "policy" / "ap_policy.md").is_file()
        assert (base / "policy" / "ap_policy.json").is_file()
        vendors = json.loads((base / "masters" / "vendors.json").read_text())
        files = sorted(p.stem for p in (base / "contracts").glob("*.md"))
        assert files == sorted(v["id"] for v in vendors) and len(files) == 40
        assert json.loads((base / "manifest.json").read_text())["counts"]["contracts"] == 40
        for rel in ("policy/ap_policy.md", f"contracts/{files[0]}.md", f"contracts/{files[-1]}.md"):
            assert (base / rel).read_bytes() == (b / split / rel).read_bytes()
