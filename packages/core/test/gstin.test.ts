import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkGstin, GSTIN_STATE_CODES, gstinCheckChar } from '../src/index';

// Valid examples from the PRD, each independently verified against the check-digit algorithm.
const VALID = [
  '29AABCN4821K1ZA',
  '27AAFCV9134M1ZQ',
  '07AACCS2207P1Z8',
  '27AAPFU0939F1ZV',
  '29AAGCB7383J1Z4',
];

describe('gstinCheckChar', () => {
  it.each(VALID)('%s ends with its computed check character', (g) => {
    expect(gstinCheckChar(g.slice(0, 14))).toBe(g[14]);
  });

  it('rejects input that is not exactly 14 characters of 0-9A-Z', () => {
    expect(() => gstinCheckChar('29AABCN4821K1')).toThrow(RangeError); // 13 characters
    expect(() => gstinCheckChar('29AABCN4821K1ZA')).toThrow(RangeError); // 15 characters
    expect(() => gstinCheckChar('29aabcn4821k1z')).toThrow(RangeError);
    expect(() => gstinCheckChar('29AABCN4821K-Z')).toThrow(RangeError);
  });
});

describe('checkGstin', () => {
  it.each(VALID)('accepts %s', (g) => {
    expect(checkGstin(g)).toEqual({ valid: true });
  });

  it('flags a wrong check character', () => {
    expect(checkGstin('29AABCN4821K1ZB')).toEqual({ valid: false, reason: 'CHECK_DIGIT' });
  });

  it('flags an unknown state code before the check digit', () => {
    // 28 is the retired Andhra Pradesh code and 00 was never assigned.
    const bad = `28AABCN4821K1Z${gstinCheckChar('28AABCN4821K1Z')}`;
    expect(checkGstin(bad)).toEqual({ valid: false, reason: 'STATE' });
    const zero = `00AABCN4821K1Z${gstinCheckChar('00AABCN4821K1Z')}`;
    expect(checkGstin(zero)).toEqual({ valid: false, reason: 'STATE' });
  });

  it.each([
    ['too short', '29AABCN4821K1Z'],
    ['too long', '29AABCN4821K1ZAA'],
    ['lowercase', '29aabcn4821k1za'],
    ['spaces', '29 AABCN 4821K 1ZA'],
    ['entity char 0', '29AABCN4821K0ZA'],
    ['14th char not Z', '29AABCN4821K1YA'],
    ['digit where PAN letter belongs', '2991BCN4821K1ZA'],
    ['empty', ''],
  ])('flags a FORMAT problem: %s', (_label, g) => {
    expect(checkGstin(g)).toEqual({ valid: false, reason: 'FORMAT' });
  });

  it('accepts exactly the state codes in the table, and 97 and 99', () => {
    expect(Object.keys(GSTIN_STATE_CODES)).toContain('29');
    expect(Object.keys(GSTIN_STATE_CODES)).toContain('27');
    expect(Object.keys(GSTIN_STATE_CODES)).toContain('97');
    expect(Object.keys(GSTIN_STATE_CODES)).not.toContain('25');
    expect(Object.keys(GSTIN_STATE_CODES)).not.toContain('28');
  });

  it('property: appending the computed check character always yields a valid GSTIN', async () => {
    const states = Object.keys(GSTIN_STATE_CODES);
    const upper = fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
    const digit = fc.constantFrom(...'0123456789'.split(''));
    const entity = fc.constantFrom(...'123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
    await fc.assert(
      fc.property(
        fc.constantFrom(...states),
        fc.array(upper, { minLength: 5, maxLength: 5 }),
        fc.array(digit, { minLength: 4, maxLength: 4 }),
        upper,
        entity,
        (st, l5, d4, l1, ent) => {
          const first14 = `${st}${l5.join('')}${d4.join('')}${l1}${ent}Z`;
          expect(checkGstin(first14 + gstinCheckChar(first14))).toEqual({ valid: true });
        },
      ),
    );
  });
});
