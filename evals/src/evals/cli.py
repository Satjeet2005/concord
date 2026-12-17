"""Entry point for `uv run evals ...`. Scoring starts at T-09; today this only parses and guards."""

import argparse

# 50% of Gemini 3.5 Flash-Lite's 500 requests/day (decision 0006).
DEFAULT_MAX_REQUESTS = 250
# 80% of Flash-Lite's 15 RPM.
DEFAULT_RPM = 12


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="evals", description="Run the Concord evals against an API.")
    p.add_argument("--split", choices=["dev", "test"], required=True)
    p.add_argument("--base-url", required=True)
    p.add_argument("--ci", action="store_true", help="Required for --split test; only CI sets it.")
    p.add_argument(
        "--rpm", type=int, default=DEFAULT_RPM, help="Max model-driven requests per minute."
    )
    p.add_argument(
        "--max-requests",
        type=int,
        default=DEFAULT_MAX_REQUESTS,
        help="Stop and ask for confirmation above this many estimated requests.",
    )
    p.add_argument("--slice", type=int, default=None, help="Run only the first N cases.")
    return p


def validate(args: argparse.Namespace) -> None:
    if args.split == "test" and not args.ci:
        raise SystemExit("refusing --split test without --ci: only CI runs the test split")


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    validate(args)
    print("evals: the runner arrives in T-09.")
    return 0
