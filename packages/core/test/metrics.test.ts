import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { percentile } from '../src/index';

describe('percentile (nearest rank)', () => {
  it('is null for no samples', () => {
    expect(percentile([], 50)).toBeNull();
  });
  it('picks the nearest rank, not an interpolation', () => {
    const xs = [10, 20, 30, 40, 50];
    expect(percentile(xs, 50)).toBe(30);
    expect(percentile(xs, 95)).toBe(50);
    expect(percentile(xs, 20)).toBe(10);
    expect(percentile(xs, 21)).toBe(20);
    expect(percentile([7], 95)).toBe(7);
  });
  it('does not need sorted input and does not change it', () => {
    const xs = [50, 10, 40, 20, 30];
    expect(percentile(xs, 50)).toBe(30);
    expect(xs).toEqual([50, 10, 40, 20, 30]);
  });
  it('always returns one of the samples, between min and max, and p50 <= p95', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 1e6 }), { minLength: 1 }), (xs) => {
        const p50 = percentile(xs, 50) as number;
        const p95 = percentile(xs, 95) as number;
        expect(xs).toContain(p50);
        expect(p50).toBeLessThanOrEqual(p95);
        expect(p95).toBeLessThanOrEqual(Math.max(...xs));
        expect(p50).toBeGreaterThanOrEqual(Math.min(...xs));
      }),
    );
  });
});
