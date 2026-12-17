"""GSTIN rules.

Must agree with packages/core/src/gstin.ts; tests/test_gstin_fixture.py proves it.
"""

import re

# 25 (merged into 26) and 28 (retired) are intentionally absent.
STATE_CODES: dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}

CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_FIRST14 = re.compile(r"[0-9A-Z]{14}")
_FORMAT = re.compile(r"\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]")


def check_char(first14: str) -> str:
    """Mod-36 check character for the first 14 characters of a GSTIN."""
    if not _FIRST14.fullmatch(first14):
        raise ValueError("check_char needs exactly 14 characters from 0-9A-Z")
    total = 0
    for i, ch in enumerate(first14):
        p = CHARSET.index(ch) * (1 if i % 2 == 0 else 2)
        total += p // 36 + p % 36
    return CHARSET[(36 - total % 36) % 36]


def check_gstin(gstin: str) -> tuple[bool, str | None]:
    """(True, None), or (False, reason) with FORMAT, STATE or CHECK_DIGIT, checked in that order."""
    if not _FORMAT.fullmatch(gstin):
        return False, "FORMAT"
    if gstin[:2] not in STATE_CODES:
        return False, "STATE"
    if check_char(gstin[:14]) != gstin[14]:
        return False, "CHECK_DIGIT"
    return True, None


def make_gstin(state_code: str, pan: str, entity: str = "1") -> str:
    """State code + PAN + entity character + 'Z' + check character."""
    first14 = f"{state_code}{pan}{entity}Z"
    return first14 + check_char(first14)
