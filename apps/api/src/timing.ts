/**
 * Server-Timing for a request: `const t = timing(); await t.lap('d1', work)` then `t.header()`.
 * Durations in milliseconds; Workers clocks move only at I/O, which is what is being timed here.
 */
export interface Timing {
  lap<T>(name: string, work: () => Promise<T>): Promise<T>;
  add(name: string, ms: number): void;
  header(): string;
}

export function timing(): Timing {
  const start = Date.now();
  const marks: [string, number][] = [];
  return {
    async lap(name, work) {
      const at = Date.now();
      try {
        return await work();
      } finally {
        marks.push([name, Date.now() - at]);
      }
    },
    add: (name, ms) => void marks.push([name, ms]),
    header: () =>
      [...marks, ['total', Date.now() - start] as [string, number]]
        .map(([n, ms]) => `${n};dur=${ms}`)
        .join(', '),
  };
}

/** A small stopwatch for code that returns its phases to a caller (the agent's `start`). */
export function laps(): {
  lap<T>(name: string, work: () => Promise<T>): Promise<T>;
  out: Record<string, number>;
} {
  const out: Record<string, number> = {};
  return {
    out,
    async lap(name, work) {
      const at = Date.now();
      try {
        return await work();
      } finally {
        out[name] = Date.now() - at;
      }
    },
  };
}
