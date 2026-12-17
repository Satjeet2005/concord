/**
 * Integer division that rounds half up: round(n / d) for n >= 0, d > 0.
 * Exact for any safe integers: it never goes through a float division.
 * This is the rounding rule the PRD uses for line taxable and tax (paise).
 */
export function divRoundHalfUp(n: number, d: number): number {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) {
    throw new RangeError('divRoundHalfUp needs safe integers');
  }
  if (n < 0 || d <= 0) {
    throw new RangeError('divRoundHalfUp needs n >= 0 and d > 0');
  }
  const r = n % d;
  const q = (n - r) / d;
  return r >= d - r ? q + 1 : q;
}
