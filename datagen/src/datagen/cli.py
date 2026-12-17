"""Entry point for `uv run datagen --seed 42`. The generator itself starts at T-04."""

import argparse

DEFAULT_SEED = 42


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="datagen", description="Generate the synthetic Concord dataset."
    )
    p.add_argument(
        "--seed", type=int, default=DEFAULT_SEED, help="Deterministic seed (default 42)."
    )
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    print(f"datagen: nothing to generate yet (seed={args.seed}); the generator arrives in T-04.")
    return 0
