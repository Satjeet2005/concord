import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { D1Throttle } from '../src/llm/throttle';
import { openDb } from './helpers/d1';

describe('D1Throttle (one per-minute budget for every Workflow instance)', () => {
  let t: Awaited<ReturnType<typeof openDb>>;
  beforeAll(async () => {
    t = await openDb();
  }, 60_000);
  afterAll(() => t.dispose());

  // A clock the test moves, and a sleep that moves it.
  function clock(start: number) {
    let now = start;
    const sleeps: number[] = [];
    return {
      now: () => now,
      // Callers sleep in parallel: the clock moves to the latest wake-up, it does not add them up.
      sleep: async (ms: number) => {
        sleeps.push(ms);
        const wake = now + ms;
        await Promise.resolve();
        now = Math.max(now, wake);
      },
      sleeps,
    };
  }

  it('lets 12 requests per minute through (2 per ten-second slot) however many callers ask at once', async () => {
    const c = clock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const slots: number[] = [];
    // 30 callers (the instances of a big batch) all ask at once.
    const th = new D1Throttle(t.d1, c.now, c.sleep, () => 0);
    await Promise.all(
      Array.from({ length: 30 }, async () => {
        slots.push((await th.acquire('gemini-x', 12)).at);
      }),
    );
    expect(slots).toHaveLength(30);
    const perSlot = new Map<number, number>();
    for (const s of slots) perSlot.set(s, (perSlot.get(s) ?? 0) + 1);
    expect(Math.max(...perSlot.values())).toBe(2);
    // 30 requests at 2 per ten seconds need at least 15 slots: no burst.
    expect(perSlot.size).toBeGreaterThanOrEqual(15);
    // Any six consecutive slots (one minute) hold at most 12 requests.
    const first = Math.min(...slots);
    for (let s = first; s < first + 60; s++) {
      let n = 0;
      for (let k = s; k < s + 6; k++) n += perSlot.get(k) ?? 0;
      expect(n).toBeLessThanOrEqual(12);
    }
  });

  it('a different model key has its own budget', async () => {
    const c = clock(Date.UTC(2026, 11, 28, 13, 0, 0));
    const th = new D1Throttle(t.d1, c.now, c.sleep, () => 0);
    await th.acquire('a', 12);
    await th.acquire('a', 12);
    await th.acquire('b', 12);
    await th.acquire('b', 12);
    expect(c.sleeps).toEqual([]);
  });

  it('gives a slot back for a gateway cache hit', async () => {
    const c = clock(Date.UTC(2026, 11, 28, 14, 0, 0));
    const th = new D1Throttle(t.d1, c.now, c.sleep, () => 0);
    const first = await th.acquire('k', 12);
    await th.acquire('k', 12);
    await th.refund(first);
    await th.acquire('k', 12); // fits again: no wait
    expect(c.sleeps).toEqual([]);
  });

  it('rejects an rpm below 1', async () => {
    const th = new D1Throttle(t.d1);
    await expect(th.acquire('k', 0)).rejects.toThrow(RangeError);
  });
});
