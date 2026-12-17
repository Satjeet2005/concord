"""Writes the 1,000-case GSTIN fixture that both the Python and TypeScript checkers must reproduce.

uv run python -m datagen.gstin_fixture --write
"""

import argparse
import json
import random
from pathlib import Path
from typing import Any

from .gstin import CHARSET, STATE_CODES, check_gstin, make_gstin

FIXTURE_PATH = (
    Path(__file__).resolve().parents[3] / "packages/core/test/fixtures/gstin-cross-language.json"
)
TOTAL = 1000
_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_KNOWN = [
    "29AABCN4821K1ZA",
    "27AAFCV9134M1ZQ",
    "07AACCS2207P1Z8",
    "27AAPFU0939F1ZV",
    "29AAGCB7383J1Z4",
]


def _valid(rng: random.Random) -> str:
    pan = (
        "".join(rng.choice(_UPPER) for _ in range(5))
        + f"{rng.randrange(10000):04d}"
        + rng.choice(_UPPER)
    )
    return make_gstin(rng.choice(sorted(STATE_CODES)), pan, rng.choice("123456789" + _UPPER))


def _bad_check(g: str, rng: random.Random) -> str:
    return g[:14] + rng.choice([c for c in CHARSET if c != g[14]])


def _bad_state(g: str, rng: random.Random) -> str:
    bad = rng.choice([f"{n:02d}" for n in range(100) if f"{n:02d}" not in STATE_CODES])
    return bad + g[2:]


def _bad_format(g: str, rng: random.Random) -> str:
    kind = rng.randrange(7)
    if kind == 0:
        return g.lower()
    if kind == 1:
        return g[:-1]
    if kind == 2:
        return g + rng.choice(CHARSET)
    if kind == 3:
        return g[:2] + " " + g[2:]
    if kind == 4:
        return g[:12] + "0" + g[13:]  # entity character 0 is not allowed
    if kind == 5:
        return g[:13] + rng.choice([c for c in CHARSET if c != "Z"]) + g[14]
    return g[:2] + rng.choice("0123456789") + g[3:]  # digit where a PAN letter belongs


def build_cases(seed: int) -> dict[str, Any]:
    rng = random.Random(f"{seed}:gstin-fixture")
    gstins: list[str] = list(_KNOWN)
    while len(gstins) < 400:
        gstins.append(_valid(rng))
    makers = (
        [_bad_check] * 2 + [_bad_state] + [_bad_format] * 2
    )  # 40% check digit, 20% state, 40% format
    while len(gstins) < TOTAL:
        gstins.append(rng.choice(makers)(_valid(rng), rng))
    cases = []
    for g in gstins:
        ok, reason = check_gstin(g)
        cases.append(
            {"gstin": g, "valid": ok} if ok else {"gstin": g, "valid": ok, "reason": reason}
        )
    return {"stateCodes": sorted(STATE_CODES), "gstins": cases}


def fixture_text(seed: int = 42) -> str:
    return json.dumps(build_cases(seed), indent=2) + "\n"


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Write the cross-language GSTIN fixture.")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument(
        "--write", action="store_true", help="Write the fixture file (otherwise print a summary)."
    )
    args = p.parse_args(argv)
    text = fixture_text(args.seed)
    if args.write:
        FIXTURE_PATH.parent.mkdir(parents=True, exist_ok=True)
        FIXTURE_PATH.write_text(text)
        print(f"wrote {FIXTURE_PATH}")
    else:
        print(f"{len(json.loads(text)['gstins'])} cases; pass --write to save them")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
