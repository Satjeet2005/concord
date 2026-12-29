"""Entry point for `uv run datagen --seed 42`.

Writes the vendor master and SKU catalogue, then 200 clean cases (masters, PDFs, labels, manifest)
under out/dev and out/test. Injected problems arrive in T-06.
"""

import argparse
import json
from pathlib import Path

from . import plan
from .catalogue import generate_catalogue
from .generate import generate
from .vendors import generate_vendors

DEFAULT_SEED = 42
DEFAULT_OUT = Path(__file__).resolve().parents[3] / "datagen" / "out"


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="datagen", description="Generate the synthetic Concord dataset."
    )
    p.add_argument(
        "--seed", type=int, default=DEFAULT_SEED, help="Deterministic seed (default 42)."
    )
    p.add_argument(
        "--out", type=Path, default=DEFAULT_OUT, help="Output folder (default datagen/out)."
    )
    p.add_argument(
        "--no-pdf", action="store_true", help="Skip PDF rendering (labels and masters only)."
    )
    p.add_argument(
        "--limit", type=int, default=None, help="Render PDFs for only the first N cases per split."
    )
    p.add_argument(
        "--number-offset",
        type=int,
        default=0,
        help="Added to the case index in PO and GRN numbers (a second dataset in one database).",
    )
    return p


def _write(path: Path, data: object) -> None:
    path.write_text(json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n")


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    args.out.mkdir(parents=True, exist_ok=True)
    plan.NUMBER_OFFSET = args.number_offset
    vendors = generate_vendors(args.seed)
    catalogue = generate_catalogue(args.seed)
    _write(args.out / "vendors.json", vendors)
    _write(args.out / "catalogue.json", catalogue)
    generate(args.seed, args.out, render_pdfs=not args.no_pdf, limit=args.limit)
    print(
        f"datagen seed={args.seed}: {len(vendors)} vendors, {len(catalogue)} SKUs, "
        f"200 cases -> {args.out}"
    )
    return 0
