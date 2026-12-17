/** GST state and territory codes (first two digits of a GSTIN). 25 (merged into 26) and 28 (retired) are not valid. */
export const GSTIN_STATE_CODES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
};

const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FIRST14 = /^[0-9A-Z]{14}$/;
const GSTIN_FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Mod-36 check character for the first 14 characters of a GSTIN. Input must be 14 chars of 0-9A-Z. */
export function gstinCheckChar(first14: string): string {
  if (!FIRST14.test(first14)) {
    throw new RangeError('gstinCheckChar needs exactly 14 characters from 0-9A-Z');
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = CHARSET.indexOf(first14.charAt(i)) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARSET.charAt((36 - (sum % 36)) % 36);
}

export type GstinResult =
  { valid: true } | { valid: false; reason: 'FORMAT' | 'STATE' | 'CHECK_DIGIT' };

/**
 * Validates a GSTIN exactly as written (callers normalise case and spaces first).
 * Reports the first failing check: format, then state code, then check digit.
 */
export function checkGstin(gstin: string): GstinResult {
  if (!GSTIN_FORMAT.test(gstin)) return { valid: false, reason: 'FORMAT' };
  if (!(gstin.slice(0, 2) in GSTIN_STATE_CODES)) return { valid: false, reason: 'STATE' };
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin.charAt(14)) {
    return { valid: false, reason: 'CHECK_DIGIT' };
  }
  return { valid: true };
}
