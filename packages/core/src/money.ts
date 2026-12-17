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

/**
 * round-half-up(a * b / d) for non-negative safe integers, exact even when a * b passes 2^53.
 * Line taxable is mulDivRoundHalfUp(qtyMilli, unitPricePaise, 1000); tax is
 * mulDivRoundHalfUp(taxable, rateBp, 10000). Throws if the result is not a safe integer.
 */
export function mulDivRoundHalfUp(a: number, b: number, d: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(d)) {
    throw new RangeError('mulDivRoundHalfUp needs safe integers');
  }
  if (a < 0 || b < 0 || d <= 0) {
    throw new RangeError('mulDivRoundHalfUp needs a >= 0, b >= 0 and d > 0');
  }
  const q = (2n * BigInt(a) * BigInt(b) + BigInt(d)) / (2n * BigInt(d));
  if (q > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('mulDivRoundHalfUp overflows');
  return Number(q);
}
