import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pacificDate } from '../src/time';

const at = (iso: string) => pacificDate(Date.parse(iso));

describe('pacificDate (the day Gemini quotas count in)', () => {
  it('rolls over at midnight Pacific Standard Time, which is 08:00 UTC in December', () => {
    expect(at('2026-12-17T07:59:59Z')).toBe('2026-12-16');
    expect(at('2026-12-17T08:00:00Z')).toBe('2026-12-17');
    expect(at('2026-12-17T23:59:59Z')).toBe('2026-12-17');
  });

  it('rolls over at 07:00 UTC in summer (Pacific Daylight Time)', () => {
    expect(at('2026-07-01T06:59:59Z')).toBe('2026-06-30');
    expect(at('2026-07-01T07:00:00Z')).toBe('2026-07-01');
  });

  it('follows the clock change in November (DST ends 1 Nov 2026) and March (starts 8 Mar 2026)', () => {
    expect(at('2026-11-01T06:59:59Z')).toBe('2026-10-31');
    expect(at('2026-11-01T07:00:00Z')).toBe('2026-11-01');
    expect(at('2026-11-02T07:59:59Z')).toBe('2026-11-01'); // that day has 25 hours
    expect(at('2026-11-02T08:00:00Z')).toBe('2026-11-02');
    expect(at('2026-03-08T07:59:59Z')).toBe('2026-03-07');
    expect(at('2026-03-08T08:00:00Z')).toBe('2026-03-08');
    expect(at('2026-03-09T06:59:59Z')).toBe('2026-03-08'); // that day has 23 hours
    expect(at('2026-03-09T07:00:00Z')).toBe('2026-03-09');
  });

  it('the year boundary: 1 Jan 2027 starts at 08:00 UTC', () => {
    expect(at('2027-01-01T07:59:59Z')).toBe('2026-12-31');
    expect(at('2027-01-01T08:00:00Z')).toBe('2027-01-01');
  });

  it('accepts a Date as well as epoch milliseconds', () => {
    expect(pacificDate(new Date('2026-12-17T12:00:00Z'))).toBe('2026-12-17');
  });

  it('is always a valid YYYY-MM-DD and never goes backwards as time moves forward', async () => {
    const t = (n: number) => Date.UTC(2020, 0, 1) + n * 60_000;
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: 0, max: 3000 }),
        (a, d) => {
          const x = pacificDate(t(a));
          const y = pacificDate(t(a + d));
          expect(x).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          expect(y >= x).toBe(true);
        },
      ),
    );
  });
});
