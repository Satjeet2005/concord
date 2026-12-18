import { normaliseAmount, normaliseDate } from '@concord/core';

/** The labelled header fields of one invoice (datagen `labels/{case}.json`, `invoices[].fields`). */
export interface HeaderFields {
  invoice_number: string;
  invoice_date: string;
  po_number: string | null;
  supplier_name: string;
  supplier_gstin: string;
  buyer_gstin: string;
  place_of_supply: string;
  bank_account: string;
  ifsc: string;
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  total_paise: number;
}

const squash = (s: string) => s.replace(/\s+/g, '');

/** Text-like candidates for a date: `2026-09-05`, `05/09/2026`, `5 Sep 2026`, `05-Sep-26`. */
const DATE_CANDIDATES = [
  /\d{4}-\d{1,2}-\d{1,2}/g,
  /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/g,
  /\d{1,2}(?:st|nd|rd|th)?[ -][A-Za-z]{3,9}\.?,?[ -]\d{2,4}/g,
];

/**
 * The labelled header values that are NOT found in `text` (the joined span text of the invoice).
 * Text values are compared with all whitespace removed. Dates and amounts are printed in several
 * formats, so a date or amount counts as found when some printed token normalises (T-10 rules) to
 * the labelled value. A tax component of 0 may simply not be printed (an inter-state invoice has
 * no CGST), so only non-zero tax components are required; taxable and total always are.
 */
export function missingHeaderValues(f: HeaderFields, text: string): string[] {
  const all = squash(text);
  const missing: string[] = [];
  for (const key of [
    'invoice_number',
    'supplier_name',
    'supplier_gstin',
    'buyer_gstin',
    'place_of_supply',
    'bank_account',
    'ifsc',
  ] as const) {
    if (!all.includes(squash(f[key]))) missing.push(key);
  }
  if (f.po_number !== null && !all.includes(squash(f.po_number))) missing.push('po_number');

  const dates = DATE_CANDIDATES.flatMap((re) => text.match(re) ?? []);
  if (
    !dates.some((d) => {
      const r = normaliseDate(d);
      return r.ok && r.value === f.invoice_date;
    })
  ) {
    missing.push('invoice_date');
  }

  const amounts = new Set(
    (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
      .map((t) => normaliseAmount(t))
      .flatMap((r) => (r.ok ? [r.value] : [])),
  );
  const required: Array<[string, number, boolean]> = [
    ['taxable_paise', f.taxable_paise, true],
    ['total_paise', f.total_paise, true],
    ['cgst_paise', f.cgst_paise, f.cgst_paise !== 0],
    ['sgst_paise', f.sgst_paise, f.sgst_paise !== 0],
    ['igst_paise', f.igst_paise, f.igst_paise !== 0],
  ];
  const hsn = hsnColumnSums(text);
  for (const [name, paise, need] of required) {
    if (!need || amounts.has(paise)) continue;
    // `landscape_hsn` prints tax only per HSN row; the invoice total is the sum of the printed rows.
    const column = name.slice(0, -'_paise'.length) as 'cgst' | 'sgst' | 'igst';
    if (column !== undefined && hsn?.[column] === paise) continue;
    missing.push(name);
  }
  return missing;
}

/**
 * Column sums of an "HSN / SAC Tax Summary" table, from lines like
 * `2201 249 18% 22.41 22.41 0 44.82` (HSN, taxable, rate, CGST, SGST, IGST, total tax).
 * Null when the text has no such table.
 */
export function hsnColumnSums(text: string): { cgst: number; sgst: number; igst: number } | null {
  const at = text.indexOf('HSN / SAC Tax Summary');
  if (at < 0) return null;
  const sums = { cgst: 0, sgst: 0, igst: 0 };
  let rows = 0;
  for (const line of text.slice(at).split('\n')) {
    const m = /^\d{4,8} \S+ \d+(?:\.\d+)?% (\S+) (\S+) (\S+) \S+$/.exec(line.trim());
    if (!m) continue;
    const [c, s, i] = [m[1], m[2], m[3]].map((v) => normaliseAmount(v ?? ''));
    if (!c?.ok || !s?.ok || !i?.ok) return null;
    sums.cgst += c.value;
    sums.sgst += s.value;
    sums.igst += i.value;
    rows++;
  }
  return rows > 0 ? sums : null;
}
