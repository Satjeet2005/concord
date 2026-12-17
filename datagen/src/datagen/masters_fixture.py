"""A small slice of the dev split's masters, committed for the API's tests.

The TypeScript tests cannot run the generator, so they read this copy: all 40 vendors, the first
eight dev cases' POs and GRNs, and a manifest in the same shape as the real one. A Python test
fails if the committed files are stale.

    uv run python -m datagen.masters_fixture --write
"""

import argparse
import json
from pathlib import Path
from typing import Any

from .catalogue import generate_catalogue
from .inject import build_dataset
from .masters import build_masters
from .vendors import generate_vendors

SEED = 42
CASES = 8
FIXTURE_DIR = (
    Path(__file__).resolve().parents[3] / "apps" / "api" / "test" / "fixtures" / "masters-sample"
)


def fixture_files() -> dict[str, Any]:
    vendors = generate_vendors(SEED)
    plans = [p for p in build_dataset(SEED, vendors, generate_catalogue(SEED)) if p.split == "dev"]
    chosen = plans[:CASES]
    masters = build_masters(chosen, vendors)
    manifest = {
        "seed": SEED,
        "split": "dev",
        "counts": {
            "vendors": len(masters["vendors"]),
            "purchase_orders": len(masters["purchase_orders"]),
            "grns": len(masters["grns"]),
            "invoices": sum(len(p.invoices) for p in chosen),
        },
    }
    return {**masters, "manifest": manifest}


def _text(data: Any) -> str:
    return json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def write(directory: Path = FIXTURE_DIR) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for name, data in fixture_files().items():
        stem = "manifest" if name == "manifest" else name
        (directory / f"{stem}.json").write_text(_text(data))


def expected_text() -> dict[str, str]:
    return {
        f"{'manifest' if n == 'manifest' else n}.json": _text(d) for n, d in fixture_files().items()
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Write the masters sample fixture")
    parser.add_argument("--write", action="store_true")
    if not parser.parse_args().write:
        parser.error("pass --write")
    write()
    print(f"wrote {FIXTURE_DIR}")


if __name__ == "__main__":
    main()
