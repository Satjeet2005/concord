/**
 * Normalisers: printed text in, canonical value out (PRD "Normalisation" table).
 * Pure and total: every function returns a result, none throws, none touches a float.
 */
import { GSTIN_STATE_CODES } from './gstin';

export type Normalised<T, R extends string = Reason> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: R };

export type Reason =
  | 'EMPTY'
  | 'INVALID'
  | 'BAD_GROUPING'
  | 'TOO_MANY_DECIMALS'
  | 'TOO_LARGE'
  | 'OUT_OF_RANGE'
  | 'IMPOSSIBLE_DATE'
  | 'BAD_LENGTH'
  | 'UNKNOWN_STATE'
  | 'STATE_CONFLICT';

const ok = <T>(value: T): Normalised<T> => ({ ok: true, value });
const fail = (reason: Reason): Normalised<never> => ({ ok: false, reason });

const WESTERN = /^\d{1,3}(,\d{3})+$/;
const INDIAN = /^\d{1,2}(,\d{2})*,\d{3}$/;

/** Splits "1,24,500.50" into digits and a fraction; the grouping must be Indian or Western. */
function splitNumber(
  body: string,
): Normalised<{ int: string; frac: string }, 'INVALID' | 'BAD_GROUPING'> {
  const m = /^([\d,]+)(?:\.(\d+))?$/.exec(body);
  if (!m?.[1]) return fail('INVALID') as Normalised<never, 'INVALID'>;
  const intPart = m[1];
  if (intPart.includes(',')) {
    if (!WESTERN.test(intPart) && !INDIAN.test(intPart)) {
      return fail('BAD_GROUPING') as Normalised<never, 'BAD_GROUPING'>;
    }
  } else if (!/^\d+$/.test(intPart)) {
    return fail('INVALID') as Normalised<never, 'INVALID'>;
  }
  return { ok: true, value: { int: intPart.replace(/,/g, ''), frac: m[2] ?? '' } };
}

/** digits * 10^decimals as an exact safe integer, from an integer part and a fraction. */
function scaled(int: string, frac: string, decimals: number): number | null {
  const n = BigInt(int + frac.padEnd(decimals, '0'));
  return n > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(n);
}

/** `₹ 6,57,500.00`, `Rs.657500`, `INR 6,57,500/-` to integer paise. More than 2 decimals is rejected. */
export function normaliseAmount(text: string): Normalised<number> {
  const body = text
    .trim()
    .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
    .replace(/\s*\/-\s*$/, '')
    .trim();
  if (body === '') return fail('EMPTY');
  const parts = splitNumber(body);
  if (!parts.ok) return fail(parts.reason);
  if (parts.value.frac.length > 2) return fail('TOO_MANY_DECIMALS');
  const paise = scaled(parts.value.int, parts.value.frac, 2);
  return paise === null ? fail('TOO_LARGE') : ok(paise);
}

export type Quantity = { readonly milli: number; readonly uom: string | null };

/** `10`, `10.000`, `2.5 kg` to milli-units plus an uppercase unit (or null when none is printed). */
export function normaliseQuantity(text: string): Normalised<Quantity> {
  const trimmed = text.trim();
  if (trimmed === '') return fail('EMPTY');
  const m = /^([\d,]+(?:\.\d+)?)\s*([A-Za-z][A-Za-z.]*)?$/.exec(trimmed);
  if (!m?.[1]) return fail('INVALID');
  const parts = splitNumber(m[1]);
  if (!parts.ok) return fail(parts.reason);
  if (parts.value.frac.length > 3) return fail('TOO_MANY_DECIMALS');
  const milli = scaled(parts.value.int, parts.value.frac, 3);
  if (milli === null) return fail('TOO_LARGE');
  const uom = m[2] ? m[2].replace(/\.$/, '').toUpperCase() : null;
  return ok({ milli, uom });
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

function monthNumber(word: string): number | null {
  const w = word.toLowerCase();
  if (w.length < 3) return null;
  const i = MONTHS.findIndex(
    (name) =>
      name === w ||
      (w.length === 3 && name.startsWith(w)) ||
      (w === 'sept' && name === 'september'),
  );
  return i < 0 ? null : i + 1;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isoDate(y: number, m: number, d: number): Normalised<string> {
  const max = m === 2 && isLeap(y) ? 29 : DAYS[m - 1];
  if (m < 1 || m > 12 || max === undefined || d < 1 || d > max) return fail('IMPOSSIBLE_DATE');
  const p = (n: number, w: number) => String(n).padStart(w, '0');
  return ok(`${p(y, 4)}-${p(m, 2)}-${p(d, 2)}`);
}

const fullYear = (s: string) => (s.length === 2 ? 2000 + Number(s) : Number(s));

/** `03/11/2026`, `03-Nov-26`, `3rd Nov 2026`, `2026-11-03` to `2026-11-03`. Slashes are always DD/MM. */
export function normaliseDate(text: string): Normalised<string> {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t === '') return fail('EMPTY');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(t);
  if (m?.[3]) return isoDate(fullYear(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})(?:st|nd|rd|th)?[ -]([A-Za-z]+)\.?,?[ -](\d{2}|\d{4})$/.exec(t);
  if (m?.[2] && m[3]) {
    const month = monthNumber(m[2]);
    return month === null ? fail('INVALID') : isoDate(fullYear(m[3]), month, Number(m[1]));
  }
  return fail('INVALID');
}

/** Uppercase, no spaces or hyphens, 15 characters. Shape only: the check digit is a separate rule. */
export function normaliseGstinText(text: string): Normalised<string> {
  const g = text.replace(/[\s-]+/g, '').toUpperCase();
  if (g === '') return fail('EMPTY');
  if (/[^0-9A-Z]/.test(g)) return fail('INVALID');
  return g.length === 15 ? ok(g) : fail('BAD_LENGTH');
}

/**
 * `INV/0042`, `inv-42`, `#INV 42` to `INV42` (decision 0017). Uppercase; leading zeros drop within
 * each digit run; separators between letters and digits drop; two adjacent digit runs keep one `-`
 * (`12/007` is `12-7`, `INV/26-27/0042` is `INV26-27-42`), so different digit runs never merge.
 */
export function normaliseInvoiceNumber(text: string): Normalised<string> {
  const upper = text.trim().toUpperCase();
  if (/[^A-Z0-9/#\s-]/.test(upper)) return fail('INVALID');
  const tokens = upper.match(/[A-Z]+|\d+/g) ?? [];
  let value = '';
  let previousWasDigits = false;
  for (const token of tokens) {
    const digits = /^\d/.test(token);
    if (digits && previousWasDigits) value += '-';
    value += digits ? token.replace(/^0+(?=\d)/, '') : token;
    previousWasDigits = digits;
  }
  return value === '' ? fail('EMPTY') : ok(value);
}

/** `18%`, `18.00 %`, `IGST @18` to basis points (1800). */
export function normaliseRate(text: string): Normalised<number> {
  const t = text.trim();
  if (t === '' || /^%$/.test(t)) return fail('EMPTY');
  const m = /^(?:[A-Za-z]+\s*)?@?\s*(\d+(?:\.\d+)?)\s*%?$/.exec(t);
  if (!m?.[1]) return fail('INVALID');
  const [int = '', frac = ''] = m[1].split('.');
  if (frac.length > 2) return fail('TOO_MANY_DECIMALS');
  const bp = scaled(int, frac, 2);
  if (bp === null || bp > 10_000) return fail('OUT_OF_RANGE');
  return ok(bp);
}

/** Standard two-letter abbreviations for the state codes that have one. */
const STATE_ABBREVIATIONS: Readonly<Record<string, string>> = {
  JK: '01',
  HP: '02',
  PB: '03',
  CH: '04',
  UK: '05',
  UT: '05',
  HR: '06',
  DL: '07',
  RJ: '08',
  UP: '09',
  BR: '10',
  SK: '11',
  AR: '12',
  NL: '13',
  MN: '14',
  MZ: '15',
  TR: '16',
  ML: '17',
  AS: '18',
  WB: '19',
  JH: '20',
  OD: '21',
  OR: '21',
  CG: '22',
  MP: '23',
  GJ: '24',
  DN: '26',
  DD: '26',
  MH: '27',
  KA: '29',
  GA: '30',
  LD: '31',
  KL: '32',
  TN: '33',
  PY: '34',
  AN: '35',
  TS: '36',
  TG: '36',
  AP: '37',
  LA: '38',
};

const stateKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const STATE_BY_NAME: ReadonlyMap<string, string> = new Map(
  Object.entries(GSTIN_STATE_CODES).map(([code, name]) => [stateKey(name), code]),
);

/** `Maharashtra`, `27-Maharashtra`, `MH`, `27` to the state code `27`. A code that disagrees with its name is rejected. */
export function normalisePlaceOfSupply(text: string): Normalised<string> {
  const t = text.trim();
  if (t === '') return fail('EMPTY');
  const digits = /\d{1,2}/.exec(t)?.[0];
  const rest = stateKey(t.replace(/\d+/g, ' '));
  let fromCode: string | null = null;
  if (digits !== undefined) {
    fromCode = digits.padStart(2, '0');
    if (!(fromCode in GSTIN_STATE_CODES)) return fail('UNKNOWN_STATE');
  }
  if (rest === '') return fromCode === null ? fail('EMPTY') : ok(fromCode);
  const fromName = STATE_BY_NAME.get(rest) ?? STATE_ABBREVIATIONS[rest.toUpperCase()] ?? null;
  if (fromName === null) return fail('UNKNOWN_STATE');
  if (fromCode !== null && fromCode !== fromName) return fail('STATE_CONFLICT');
  return ok(fromName);
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** Canonical text of an amount: `6575000.00`. `normaliseAmount` reads it back to the same paise. */
export function formatPaise(paise: number): string {
  const whole = (paise - (paise % 100)) / 100;
  return `${whole}.${pad(paise % 100, 2)}`;
}

/** Canonical text of a quantity: `2.500 KG`. */
export function formatMilli(milli: number, uom: string | null): string {
  const whole = (milli - (milli % 1000)) / 1000;
  return `${whole}.${pad(milli % 1000, 3)}${uom === null ? '' : ` ${uom}`}`;
}

/** Canonical text of a rate: `18.00%`. */
export function formatRateBp(bp: number): string {
  return `${(bp - (bp % 100)) / 100}.${pad(bp % 100, 2)}%`;
}
