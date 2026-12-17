import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { divRoundHalfUp } from '../src/index';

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
