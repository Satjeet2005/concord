"""Digests of a generated output folder, for the golden test. `--write` re-pins them."""

import hashlib
import json
import sys
from pathlib import Path

from .generate import GENERATOR_VERSION, generate

GOLDEN = Path(__file__).parents[2] / "tests" / "golden_seed42.json"
PARTS = ("masters", "labels", "policy", "contracts")


def digest(out: Path) -> dict[str, str]:
    result: dict[str, str] = {}
    for split in ("dev", "test"):
        for part in PARTS:
            h = hashlib.sha256()
            for f in sorted((out / split / part).glob("*")):
                h.update(f.name.encode() + b"\0" + f.read_bytes())
            result[f"{split}/{part}"] = h.hexdigest()
        result[f"{split}/manifest"] = hashlib.sha256(
            (out / split / "manifest.json").read_bytes()
        ).hexdigest()
    return result


def main() -> None:
    if "--write" not in sys.argv:
        raise SystemExit("pass --write to re-pin tests/golden_seed42.json")
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)
        generate(42, out, render_pdfs=False)
        counts = {
            s: {
                k: json.loads((out / s / "manifest.json").read_text())["counts"][k]
                for k in ("po_lines", "grn_lines")
            }
            for s in ("dev", "test")
        }
        GOLDEN.write_text(
            json.dumps(
                {"generator_version": GENERATOR_VERSION, "counts": counts, "digests": digest(out)},
                indent=2,
                sort_keys=True,
            )
            + "\n"
        )


if __name__ == "__main__":
    main()
