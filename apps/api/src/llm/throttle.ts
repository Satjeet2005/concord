/**
 * Sliding-window request throttle: at most `rpm` calls per 60 seconds per key. `acquire` waits
 * (through the injected `sleep`) until a slot is free and returns a ticket; `refund` gives the slot
 * back, which `llm/call.ts` does for a gateway cache hit because that call never reached the
 * provider.
 */
export class Throttle {
  private readonly stamps = new Map<string, number[]>();
  constructor(
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
    private readonly windowMs = 60_000,
  ) {}

  async acquire(key: string, rpm: number): Promise<{ key: string; at: number }> {
    if (!Number.isFinite(rpm) || rpm < 1)
      throw new RangeError(`rpm must be a number of at least 1, got ${rpm}`);
    for (;;) {
      const t = this.now();
      const live = (this.stamps.get(key) ?? []).filter((s) => t - s < this.windowMs);
      this.stamps.set(key, live);
      if (live.length < rpm) {
        live.push(t);
        return { key, at: t };
      }
      const oldest = live[0] ?? t;
      await this.sleep(Math.max(1, oldest + this.windowMs - t));
    }
  }

  refund(ticket: { key: string; at: number }): void {
    const list = this.stamps.get(ticket.key);
    if (!list) return;
    const i = list.indexOf(ticket.at);
    if (i >= 0) list.splice(i, 1);
  }
}

/** What `callLlm` needs from a throttle: wait for a slot, and give it back for a cache hit. */
export interface RpmGate {
  acquire(key: string, rpm: number): Promise<{ key: string; at: number }>;
  refund(ticket: { key: string; at: number }): void | Promise<void>;
}

/** The slot window of the shared throttle: a minute is six slots of ten seconds. */
export const SLOT_MS = 10_000;

/**
 * One requests-per-minute budget shared by every Workflow instance (and isolate) of the Worker.
 * The minute is cut into ten-second slots; each slot holds at most `floor(rpm / 6)` requests,
 * counted in the D1 table `request_counters` by one atomic upsert. A caller that finds its slot
 * full sleeps to the next one (plus a little jitter, so waiting instances do not all wake at once).
 * Any 60 seconds touch at most seven slots, so the provider's rolling minute never sees more than
 * `7 * floor(rpm / 6)` (14 at 12 requests per minute, under Gemini's 15).
 */
export class D1Throttle implements RpmGate {
  constructor(
    private readonly d1: D1Database,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
    private readonly random: () => number = Math.random,
  ) {}

  async acquire(key: string, rpm: number): Promise<{ key: string; at: number }> {
    if (!Number.isFinite(rpm) || rpm < 1)
      throw new RangeError(`rpm must be a number of at least 1, got ${rpm}`);
    const perSlot = Math.max(1, Math.floor(rpm / 6));
    for (;;) {
      const t = this.now();
      const slot = Math.floor(t / SLOT_MS);
      const row = await this.d1
        .prepare(
          `INSERT INTO request_counters (scope, bucket, count, updated_at) VALUES (?1, ?2, 1, ?3)
           ON CONFLICT (scope, bucket) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at
           WHERE request_counters.count < ?4
           RETURNING count`,
        )
        .bind(`rpm:${key}`, String(slot), t, perSlot)
        .first<{ count: number }>();
      if (row !== null) return { key, at: slot };
      const untilNext = (slot + 1) * SLOT_MS - t;
      await this.sleep(untilNext + Math.floor(this.random() * 1500));
    }
  }

  async refund(ticket: { key: string; at: number }): Promise<void> {
    await this.d1
      .prepare(
        'UPDATE request_counters SET count = max(count - 1, 0) WHERE scope = ?1 AND bucket = ?2',
      )
      .bind(`rpm:${ticket.key}`, String(ticket.at))
      .run();
  }
}
