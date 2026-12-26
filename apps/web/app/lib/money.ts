/**
 * Display formatting over integer paise and milli-units. No float ever enters or leaves: the whole
 * rupees go through Intl as a BigInt (en-IN lakh/crore grouping) and the paise are appended as text.
 */
const grouping = new Intl.NumberFormat('en-IN');

export function formatInr(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = BigInt(Math.abs(paise));
  const rupees = grouping.format(abs / 100n);
  return `${sign}₹${rupees}.${String(abs % 100n).padStart(2, '0')}`;
}

/** `₹1.2L`-style short form is deliberately not offered: the ledger always shows exact paise. */
export function formatQty(milli: number, uom?: string): string {
  const abs = Math.abs(milli);
  const whole = Math.floor(abs / 1000);
  const frac = abs % 1000;
  const text =
    frac === 0 ? `${whole}` : `${whole}.${String(frac).padStart(3, '0').replace(/0+$/, '')}`;
  return `${milli < 0 ? '-' : ''}${text}${uom ? ` ${uom}` : ''}`;
}

export function formatRateBp(bp: number): string {
  const whole = Math.floor(bp / 100);
  const frac = bp % 100;
  return `${whole}${frac === 0 ? '' : `.${String(frac).padStart(2, '0').replace(/0+$/, '')}`}%`;
}

/** `2026-09-29` to `29 Sep 2026`. Dates are ISO strings from the API; no Date maths on them. */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const name = months[Number(m) - 1];
  return y && m && d && name ? `${Number(d)} ${name} ${y}` : iso;
}
