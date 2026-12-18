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
