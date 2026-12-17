"""Deterministic ids: a prefix plus 26 Crockford base32 characters from a hash (ULID-shaped)."""

import hashlib

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def det_id(prefix: str, *parts: object) -> str:
    """Same prefix and parts always give the same id, whatever the machine or Python version."""
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode()).digest()
    n = int.from_bytes(digest[:16], "big")  # 128 bits -> 26 base32 chars
    chars = []
    for _ in range(26):
        chars.append(_CROCKFORD[n & 31])
        n >>= 5
    return f"{prefix}_{''.join(reversed(chars))}"
