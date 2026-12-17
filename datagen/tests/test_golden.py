"""Pins what `--seed 42` writes, so a change to the generator cannot slip through unseen.

The same-seed tests compare two runs of the same code; they cannot see a commit that changes
the output for everyone. This one can. If it fails on purpose: bump GENERATOR_VERSION, run
`uv run python -m datagen.golden --write`, and re-import the splits.
"""

import json
from pathlib import Path

from datagen.generate import GENERATOR_VERSION, generate
from datagen.golden import digest

GOLDEN = Path(__file__).parent / "golden_seed42.json"


def test_seed_42_output_matches_the_pinned_digests(tmp_path):
    generate(42, tmp_path, render_pdfs=False)
    pinned = json.loads(GOLDEN.read_text())
    assert pinned["generator_version"] == GENERATOR_VERSION, "bump and re-pin together"
    assert digest(tmp_path) == pinned["digests"]


def test_pinned_line_counts_are_the_ones_the_manifest_reports(tmp_path):
    generate(42, tmp_path, render_pdfs=False)
    pinned = json.loads(GOLDEN.read_text())["counts"]
    for split in ("dev", "test"):
        counts = json.loads((tmp_path / split / "manifest.json").read_text())["counts"]
        assert counts["po_lines"] == pinned[split]["po_lines"]
        assert counts["grn_lines"] == pinned[split]["grn_lines"]
