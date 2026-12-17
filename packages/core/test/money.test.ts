import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { divRoundHalfUp, mulDivRoundHalfUp } from '../src/index';

describe('divRoundHalfUp', () => {
  it('rounds exact halves up', () => {
    expect(divRoundHalfUp(5, 2)).toBe(3);
    expect(divRoundHalfUp(4, 2)).toBe(2);
    expect(divRoundHalfUp(1, 2)).toBe(1);
    expect(divRoundHalfUp(0, 7)).toBe(0);
  });

  it('rounds below half down and above half up', () => {
    expect(divRoundHalfUp(14, 10)).toBe(1);
    expect(divRoundHalfUp(16, 10)).toBe(2);
  });

  it('rejects floats, negatives and non-positive divisors', () => {
    expect(() => divRoundHalfUp(1.5, 2)).toThrow();
    expect(() => divRoundHalfUp(-1, 2)).toThrow();
    expect(() => divRoundHalfUp(1, 0)).toThrow();
    expect(() => divRoundHalfUp(1, 2.5)).toThrow();
  });

  it('matches exact BigInt arithmetic and never drifts more than half a unit', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (n, d) => {
          const got = divRoundHalfUp(n, d);
          const big = (2n * BigInt(n) + BigInt(d)) / (2n * BigInt(d));
          expect(BigInt(got)).toBe(big);
          expect(Math.abs(got * d - n)).toBeLessThanOrEqual(d / 2);
        },
      ),
    );
  });
});

describe('mulDivRoundHalfUp', () => {
  it('is exact where the product passes 2^53', () => {
    // 999,999,999 x 999,999,999 = 999999998000000001 (> 2^53); / 1000 rounds to 999999998000000
    expect(mulDivRoundHalfUp(999_999_999, 999_999_999, 1000)).toBe(999_999_998_000_000);
  });

  it('rounds exact halves up, like divRoundHalfUp', () => {
    expect(mulDivRoundHalfUp(5, 1, 2)).toBe(3);
    expect(mulDivRoundHalfUp(2500, 1800, 10_000)).toBe(450);
    expect(mulDivRoundHalfUp(1, 1, 2)).toBe(1);
  });

  it('rejects floats, negatives, a zero divisor and a result beyond a safe integer', () => {
    expect(() => mulDivRoundHalfUp(1.5, 2, 3)).toThrow();
    expect(() => mulDivRoundHalfUp(-1, 2, 3)).toThrow();
    expect(() => mulDivRoundHalfUp(1, 2, 0)).toThrow();
    expect(() => mulDivRoundHalfUp(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 1)).toThrow();
  });

  it('matches BigInt arithmetic for any safe inputs', async () => {
    await fc.assert(
      fc.property(
        fc.nat({ max: Number.MAX_SAFE_INTEGER }),
        fc.nat({ max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (a, b, d) => {
          const n = BigInt(a) * BigInt(b);
          const exact = (2n * n + BigInt(d)) / (2n * BigInt(d)); // floor((2n + d) / 2d)
          if (exact <= BigInt(Number.MAX_SAFE_INTEGER)) {
            expect(mulDivRoundHalfUp(a, b, d)).toBe(Number(exact));
          } else {
            expect(() => mulDivRoundHalfUp(a, b, d)).toThrow();
          }
        },
      ),
    );
  });
});
