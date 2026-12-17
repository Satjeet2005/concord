"""Integer money maths and the printing styles used on documents. Never uses floats for money."""

_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def div_round_half_up(n: int, d: int) -> int:
    """round(n / d) for n >= 0, d > 0, exact. Mirrors divRoundHalfUp in packages/core."""
    if n < 0 or d <= 0:
        raise ValueError("div_round_half_up needs n >= 0 and d > 0")
    q, r = divmod(n, d)
    return q + 1 if r >= d - r else q


def line_taxable(qty_milli: int, unit_price_paise: int) -> int:
    """Line taxable value in paise: round-half-up(qty_milli x unit_price_paise / 1000)."""
    return div_round_half_up(qty_milli * unit_price_paise, 1000)


def line_tax(taxable_paise: int, rate_bp: int) -> int:
    """Line tax in paise: round-half-up(taxable x rate_bp / 10000)."""
    return div_round_half_up(taxable_paise * rate_bp, 10000)


def _group_indian(digits: str) -> str:
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    parts = []
    while len(head) > 2:
        parts.append(head[-2:])
        head = head[:-2]
    if head:
        parts.append(head)
    return ",".join(reversed(parts)) + "," + tail


def format_amount(paise: int, *, grouping: str, decimals: bool, mark: str) -> str:
    """Print an amount like a supplier: 1,24,500.00 or 124500, with a ₹, Rs. or INR mark."""
    rupees, p = divmod(paise, 100)
    if not decimals and p != 0:
        raise ValueError("cannot print without decimals when paise are non-zero")
    whole = _group_indian(str(rupees)) if grouping == "indian" else str(rupees)
    text = f"{whole}.{p:02d}" if decimals else whole
    if mark == "₹":
        return f"₹ {text}"
    if mark == "Rs.":
        return f"Rs.{text}"
    if mark == "INR":
        return f"INR {text}" if decimals else f"INR {text}/-"
    return text


def format_date(iso: str, style: str) -> str:
    y, m, d = iso.split("-")
    if style == "dmy_slash":
        return f"{d}/{m}/{y}"
    if style == "dmy_mon":
        return f"{d}-{_MONTHS[int(m) - 1]}-{y[2:]}"
    if style == "iso":
        return iso
    raise ValueError(f"unknown date style {style}")


def format_qty(qty_milli: int, *, decimals: bool) -> str:
    whole, frac = divmod(qty_milli, 1000)
    if decimals:
        return f"{whole}.{frac:03d}"
    return str(whole) if frac == 0 else f"{whole}.{f'{frac:03d}'.rstrip('0')}"
