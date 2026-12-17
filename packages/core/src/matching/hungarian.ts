/**
 * Kuhn-Munkres (the Hungarian algorithm) in O(n^3) on a square matrix of exact integers.
 * BigInt keeps the tie-break perturbation exact, so the result never depends on float rounding.
 */
function solve(cost: readonly (readonly bigint[])[]): number[] {
  const n = cost.length;
  const INF = 1n << 200n;
  // 1-indexed potentials and matching, as in the classic formulation
  const u = new Array<bigint>(n + 1).fill(0n);
  const v = new Array<bigint>(n + 1).fill(0n);
  const p = new Array<number>(n + 1).fill(0); // p[j] = row matched to column j
  const way = new Array<number>(n + 1).fill(0);
  const at = (i: number, j: number): bigint => cost[i - 1]?.[j - 1] ?? INF;
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<bigint>(n + 1).fill(INF);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0] ?? 0;
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = at(i0, j) - (u[i0] ?? 0n) - (v[j] ?? 0n);
        if (cur < (minv[j] ?? INF)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if ((minv[j] ?? INF) < delta) {
          delta = minv[j] ?? INF;
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          const row = p[j] ?? 0;
          u[row] = (u[row] ?? 0n) + delta;
          v[j] = (v[j] ?? 0n) - delta;
        } else {
          minv[j] = (minv[j] ?? INF) - delta;
        }
      }
      j0 = j1;
    } while ((p[j0] ?? 0) !== 0);
    do {
      const j1 = way[j0] ?? 0;
      p[j0] = p[j1] ?? 0;
      j0 = j1;
    } while (j0 !== 0);
  }
  const rowToCol = new Array<number>(n).fill(-1);
  for (let j = 1; j <= n; j++) {
    const row = p[j] ?? 0;
    if (row > 0) rowToCol[row - 1] = j - 1;
  }
  return rowToCol;
}

/**
 * Minimum-cost assignment of rows to columns on a square integer matrix. Among all optimal
 * assignments it returns the lexicographically smallest one: row 0 takes the lowest column it can,
 * then row 1, and so on. Rows and columns are meant to be sorted by line number first, so the
 * tie-break goes toward the lower line number and never depends on input order.
 *
 * Returns `result[row] = column`.
 */
export function assign(cost: readonly (readonly number[])[]): number[] {
  const n = cost.length;
  if (n === 0) return [];
  for (const row of cost) {
    if (row.length !== n) throw new RangeError('assign needs a square matrix');
    for (const c of row) {
      if (!Number.isSafeInteger(c)) throw new RangeError('assign needs integer costs');
    }
  }
  // cost' = cost * N^n + sum over rows of column * N^(n-1-row): the second term is below N^n,
  // so it only ever breaks ties, and it orders them lexicographically.
  const N = BigInt(n);
  const scale = N ** N;
  const perturbed = cost.map((row, i) => {
    const weight = N ** BigInt(n - 1 - i);
    return row.map((c, j) => BigInt(c) * scale + BigInt(j) * weight);
  });
  return solve(perturbed);
}
