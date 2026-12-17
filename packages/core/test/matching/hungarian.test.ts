import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assign } from '../../src/index';

/** Every permutation of 0..n-1 in lexicographic order. */
function* permutations(n: number): Generator<number[]> {
  const rec = function* (prefix: number[], rest: number[]): Generator<number[]> {
    if (rest.length === 0) {
      yield prefix;
      return;
    }
    for (let k = 0; k < rest.length; k++) {
      yield* rec([...prefix, rest[k] as number], [...rest.slice(0, k), ...rest.slice(k + 1)]);
    }
  };
  yield* rec([], [...Array(n).keys()]);
}

const total = (cost: number[][], a: number[]) => a.reduce((s, c, r) => s + (cost[r]?.[c] ?? 0), 0);

/** The reference answer: the cheapest permutation, the lexicographically first among ties. */
function bruteForce(cost: number[][]): number[] {
  let best: number[] = [];
  let bestCost = Number.POSITIVE_INFINITY;
  for (const perm of permutations(cost.length)) {
    const c = total(cost, perm);
    if (c < bestCost) {
      bestCost = c;
      best = perm;
    }
  }
  return best;
}

describe('assign (Hungarian)', () => {
  it('solves a known 3x3 case', () => {
    const cost = [
      [4, 1, 3],
      [2, 0, 5],
      [3, 2, 2],
    ];
    expect(assign(cost)).toEqual([1, 0, 2]); // 1 + 2 + 2 = 5
  });

  it('handles the empty and 1x1 matrices', () => {
    expect(assign([])).toEqual([]);
    expect(assign([[7]])).toEqual([0]);
  });

  it('rejects a matrix that is not square, or has a float', () => {
    expect(() => assign([[1, 2]])).toThrow();
    expect(() => assign([[1.5]])).toThrow();
  });

  it('breaks an all-equal matrix toward the lower index: the identity', () => {
    expect(
      assign([
        [5, 5, 5],
        [5, 5, 5],
        [5, 5, 5],
      ]),
    ).toEqual([0, 1, 2]);
  });

  it('gives the first row the lowest column among equal optima', () => {
    // rows 0 and 1 are interchangeable on columns 0 and 1
    const cost = [
      [0, 0, 9],
      [0, 0, 9],
      [9, 9, 0],
    ];
    expect(assign(cost)).toEqual([0, 1, 2]);
  });

  it('equals the brute-force optimum, and its tie-break, on random matrices up to 6x6', async () => {
    const matrix = fc.integer({ min: 1, max: 6 }).chain((n) =>
      fc.array(fc.array(fc.integer({ min: 0, max: 6 }), { minLength: n, maxLength: n }), {
        minLength: n,
        maxLength: n,
      }),
    );
    await fc.assert(
      fc.property(matrix, (cost) => {
        expect(assign(cost)).toEqual(bruteForce(cost));
      }),
      { numRuns: 1500 },
    );
  });

  it('equals the brute-force cost on wide-range matrices (few ties)', async () => {
    const matrix = fc.integer({ min: 1, max: 6 }).chain((n) =>
      fc.array(fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: n, maxLength: n }), {
        minLength: n,
        maxLength: n,
      }),
    );
    await fc.assert(
      fc.property(matrix, (cost) => {
        expect(total(cost, assign(cost))).toBe(total(cost, bruteForce(cost)));
      }),
      { numRuns: 500 },
    );
  });

  it('returns a permutation at n = 50 (the largest PO the PRD allows)', () => {
    const n = 50;
    const cost = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => ((i * 31 + j * 17) % 97) * 1000),
    );
    const result = assign(cost);
    expect(new Set(result).size).toBe(n);
  });
});
