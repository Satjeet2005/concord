"""Entry point for `uv run evals ...`. Scoring starts at T-09; today this only parses and guards."""

import argparse
import json
import os
from pathlib import Path

# 50% of Gemini 3.5 Flash-Lite's 500 requests/day (decision 0006).
DEFAULT_MAX_REQUESTS = 250
# 80% of Flash-Lite's 15 RPM.
DEFAULT_RPM = 12


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="evals", description="Run the Concord evals against an API.")
    p.add_argument("--split", choices=["dev", "test"], required=True)
    p.add_argument("--base-url", help="API to score. Omit with --stub.")
    p.add_argument("--stub", action="store_true", help="Score the built-in everything-ready stub.")
    p.add_argument("--data-dir", default="datagen/out", help="Where `uv run datagen` wrote splits.")
    p.add_argument("--out-dir", default="evals/reports")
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
    p.add_argument(
        "--post",
        action="store_true",
        help="Post the report to /v1/eval-runs (needs --base-url and CONCORD_CI_TOKEN).",
    )
    p.add_argument(
        "--baseline",
        help="A report from main: exit 1 when any metric is worse by more than 2 points (T-25).",
    )
    p.add_argument("--comment-file", help="Write the PR comment (Markdown) here.")
    p.add_argument(
        "--batch-size",
        type=int,
        default=50,
        help="Invoices per batch (max 50). Batches run one after another; small ones pace a run "
        "under the provider's requests-per-minute limit.",
    )
    p.add_argument(
        "--no-probe",
        action="store_true",
        help="Do not read the staging request count (the cap is then only the planning estimate).",
    )
    p.add_argument(
        "--score-batches",
        help="Comma-separated batch ids an earlier run finished: score them, send nothing.",
    )
    p.add_argument(
        "--resume",
        action="store_true",
        help="Skip invoices already scored in the state file and add to it.",
    )
    p.add_argument("--slice", type=int, default=None, help="Run only the first N cases.")
    return p


def validate(args: argparse.Namespace) -> None:
    if args.split == "test" and not args.ci:
        raise SystemExit("refusing --split test without --ci: only CI runs the test split")
    if not args.stub and not args.base_url:
        raise SystemExit("give --base-url, or --stub to score the built-in stub")
    if args.post and (args.stub or not os.environ.get("CONCORD_CI_TOKEN")):
        raise SystemExit("--post needs --base-url (not --stub) and CONCORD_CI_TOKEN")


def main(argv: list[str] | None = None) -> int:
    from .compare import comment, regressions
    from .runner import REQUESTS_PER_CASE, d1_request_probe, markdown, post_report, run
    from .stub import serve_stub

    args = build_parser().parse_args(argv)
    validate(args)
    split_dir = Path(args.data_dir) / args.split
    token = os.environ.get("CONCORD_CI_TOKEN")

    def go(url: str) -> dict:
        return run(
            split_dir,
            base_url=url,
            ci_token=token,
            user_token=os.environ.get("CONCORD_TOKEN_CLERK"),
            slice_n=args.slice,
            max_requests=args.max_requests,
            batch_size=args.batch_size,
            state_path=Path(args.out_dir) / f"state_{args.split}.json",
            resume=args.resume or bool(args.score_batches),
            existing_batches=args.score_batches.split(",") if args.score_batches else None,
            requests_per_case=0 if args.stub else REQUESTS_PER_CASE,
            placeholder_pdfs=args.stub,
            request_probe=None if args.stub or args.no_probe else d1_request_probe(),
        )

    if args.stub:
        with serve_stub() as url:
            report = go(url)
    else:
        report = go(args.base_url)
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    stem = f"{report['at']}_{report['sha']}"
    (out / f"{stem}.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    (out / f"{stem}.md").write_text(markdown(report))
    print(markdown(report))
    if args.post:
        print(f"posted as eval run {post_report(report, args.base_url, token or '')}")
    bad: list[dict] = []
    baseline = None
    if args.baseline:
        baseline = json.loads(Path(args.baseline).read_text())
        bad = regressions(report["metrics"], baseline["metrics"])
        for b in bad:
            print(
                f"REGRESSION {b['metric']}: {b['baseline']:.3f} -> {b['current']:.3f} "
                f"({b['worse_by'] * 100:.1f} points worse)"
            )
    if args.comment_file:
        Path(args.comment_file).write_text(comment(report, baseline, bad))
    return 0 if report["gates_passed"] and not bad else 1
