import { describe, expect, it } from 'vitest';
import { checkGstin, GSTIN_STATE_CODES } from '../src/index';
import cases from './fixtures/gstin-cross-language.json';

// The fixture is written by the Python generator (`uv run python -m datagen.gstin_fixture --write`).
// The Python test regenerates it and fails if it changed, so both checkers are held to the same answers.
describe('Python and TypeScript GSTIN checkers agree', () => {
  it('uses the same state-code table', () => {
    expect(Object.keys(GSTIN_STATE_CODES).sort()).toEqual([...cases.stateCodes].sort());
  });

  it('matches Python on all 1,000 GSTINs (valid and corrupted)', () => {
    expect(cases.gstins.length).toBe(1000);
    const disagreements = cases.gstins.filter((c) => {
      const got = checkGstin(c.gstin);
      const want = c.valid ? { valid: true } : { valid: false, reason: c.reason };
      return JSON.stringify(got) !== JSON.stringify(want);
    });
    expect(disagreements).toEqual([]);
  });

  it('covers every verdict, so the comparison is not trivial', () => {
    const reasons = new Set(cases.gstins.map((c) => (c.valid ? 'OK' : c.reason)));
    expect([...reasons].sort()).toEqual(['CHECK_DIGIT', 'FORMAT', 'OK', 'STATE']);
  });
});
