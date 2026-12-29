/**
 * Grounding: proves a value the model returned really sits in the spans it cited, before anything
 * downstream trusts it (PRD "Extraction and grounding"). Pure: it never calls a model and never
 * decides a status; a failure becomes FIELD_UNVERIFIED or a repair call elsewhere.
 */
import { normaliseAmount, normaliseDate, normaliseQuantity, normaliseRate } from './normalise';
import { type ParsedDocument, spanText } from './spans';

export type FieldKind = 'amount' | 'quantity' | 'date' | 'rate' | 'text';

/** Field name (header or line) to how its value is compared with the cited text. */
export const FIELD_KINDS = {
  invoiceNumber: 'text',
  invoiceDate: 'date',
  poNumber: 'text',
  supplierName: 'text',
  supplierGstin: 'text',
  buyerGstin: 'text',
  placeOfSupply: 'text',
  bankAccount: 'text',
  ifsc: 'text',
  taxableTotal: 'amount',
  cgstTotal: 'amount',
  sgstTotal: 'amount',
  igstTotal: 'amount',
  grandTotal: 'amount',
  description: 'text',
  sku: 'text',
  hsn: 'text',
  quantity: 'quantity',
  uom: 'text',
  unitPrice: 'amount',
  gstRate: 'rate',
  lineTaxable: 'amount',
  taxAmount: 'amount',
} as const satisfies Record<string, FieldKind>;

export type GroundFailure = 'UNKNOWN_SPAN' | 'VALUE_NOT_IN_SPANS' | 'NULL_WITH_SPANS';
/** Not a grounding result: finishExtraction raises it when a critical total came back null. */
export type NullBut = 'NULL_BUT_PRINTED';

export interface Citation {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GroundInput {
  kind: FieldKind;
  /** As the model returned it, null when the document does not show the value. */
  value: string | null;
  spanIds: number[];
  doc: ParsedDocument;
}

export type GroundResult =
  { ok: true; citation: Citation[] } | { ok: false; reason: GroundFailure };

/** A near match passes at this Levenshtein ratio or higher. */
export const TEXT_MATCH_RATIO = 0.92;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * The best match of `value` against any substring of `text`: 1 - (fewest edits) / value length
 * (Sellers' variant of Levenshtein, with a free start and end in `text`). 0 when either is empty.
 */
export function levenshteinRatioInText(value: string, text: string): number {
  const m = value.length;
  const n = text.length;
  if (m === 0 || n === 0) return 0;
  let prev = Array.from({ length: n + 1 }, () => 0);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const sub = (prev[j - 1] ?? 0) + (value[i - 1] === text[j - 1] ? 0 : 1);
      cur.push(Math.min(sub, (prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1));
    }
    prev = cur;
  }
  return Math.max(0, 1 - Math.min(...prev) / m);
}

const collapse = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
const squash = (s: string): string => s.toLowerCase().replace(/\s+/g, '');

const DATE_TOKENS = [
  /\d{4}-\d{1,2}-\d{1,2}/g,
  /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/g,
  /\d{1,2}(?:st|nd|rd|th)?[ -][A-Za-z]{3,9}\.?,?[ -]\d{2,4}/g,
];

/**
 * amount, quantity and rate: the number has to BE a cited span (currency marks, separators and a
 * trailing unit allowed), not a token inside other text. A model that cites a description like
 * "conduit pipe 25mm 3 metre" for a quantity of 3 would otherwise pass (c_0072 line 4).
 */
/** A short label ending in a colon ("Taxable Value: Rs.9,44,792.00") may lead the number in one span.
 * The label holds no digit, and the number must be the whole remainder after the colon, so
 * "Item 3: 12 pcs" does not ground a quantity of 3 and free text (the c_0072 description) does not either. */
const LABEL_PREFIX = /^\s*[^\d:]{1,40}:\s*/;
const NUMBER_SPAN = {
  amount: /^\s*(?:₹|Rs\.?|INR)?\s*\d[\d,]*(?:\.\d+)?\s*(?:\/-|INR|only)?\s*$/i,
  quantity: /^\s*\d[\d,]*(?:\.\d+)?\s*(?:[A-Za-z][A-Za-z.]{0,9})?\s*$/,
  rate: /^\s*(?:@\s*)?\d+(?:\.\d+)?\s*%?\s*$/,
} as const;

function numberSpanMatches(
  kind: 'amount' | 'quantity' | 'rate',
  value: string,
  rawSpanText: string,
): boolean {
  const spanText = rawSpanText.replace(LABEL_PREFIX, '');
  if (!NUMBER_SPAN[kind].test(spanText)) return false;
  switch (kind) {
    case 'amount': {
      const want = normaliseAmount(value);
      const got = normaliseAmount(spanText.replace(/\/-|only|INR$/gi, ''));
      return want.ok && got.ok && got.value === want.value;
    }
    case 'quantity': {
      const want = normaliseQuantity(value);
      const got = normaliseQuantity(spanText);
      return want.ok && got.ok && got.value.milli === want.value.milli;
    }
    case 'rate': {
      const want = normaliseRate(value);
      const got = normaliseRate(spanText.replace(/^\s*@/, ''));
      return want.ok && got.ok && got.value === want.value;
    }
  }
}

function matches(
  kind: Exclude<FieldKind, 'text'>,
  value: string,
  texts: string[],
  text: string,
): boolean {
  if (kind === 'date') {
    const want = normaliseDate(value);
    if (!want.ok) return false;
    return DATE_TOKENS.flatMap((re) => text.match(re) ?? []).some((t) => {
      const r = normaliseDate(t);
      return r.ok && r.value === want.value;
    });
  }
  return texts.some((t) => numberSpanMatches(kind, value, t));
}

function textMatches(value: string, text: string): boolean {
  const v = collapse(value);
  if (v === '') return false;
  const t = collapse(text);
  if (t.includes(v)) return true;
  // The same characters with different spacing (a GSTIN printed in groups).
  if (squash(t).includes(squash(v))) return true;
  return levenshteinRatioInText(v, t) >= TEXT_MATCH_RATIO;
}

/** The union of the cited boxes, one per page. */
export function citationOf(doc: ParsedDocument, ids: number[]): Citation[] {
  const want = new Set(ids);
  const byPage = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
  for (const s of doc.spans) {
    if (!want.has(s.id)) continue;
    const b = byPage.get(s.page);
    if (!b) byPage.set(s.page, { x0: s.x, y0: s.y, x1: s.x + s.w, y1: s.y + s.h });
    else {
      b.x0 = Math.min(b.x0, s.x);
      b.y0 = Math.min(b.y0, s.y);
      b.x1 = Math.max(b.x1, s.x + s.w);
      b.y1 = Math.max(b.y1, s.y + s.h);
    }
  }
  return [...byPage]
    .sort((a, b) => a[0] - b[0])
    .map(([page, b]) => ({
      page,
      x: round1(b.x0),
      y: round1(b.y0),
      w: round1(b.x1 - b.x0),
      h: round1(b.y1 - b.y0),
    }));
}

export function ground({ kind, value, spanIds, doc }: GroundInput): GroundResult {
  if (value === null) {
    return spanIds.length === 0
      ? { ok: true, citation: [] }
      : { ok: false, reason: 'NULL_WITH_SPANS' };
  }
  const known = new Set(doc.spans.map((s) => s.id));
  if (spanIds.some((id) => !known.has(id))) return { ok: false, reason: 'UNKNOWN_SPAN' };
  if (spanIds.length === 0) return { ok: false, reason: 'VALUE_NOT_IN_SPANS' };
  const text = spanText(doc, spanIds);
  const want = new Set(spanIds);
  const texts = doc.spans.filter((sp) => want.has(sp.id)).map((sp) => sp.text);
  const found = kind === 'text' ? textMatches(value, text) : matches(kind, value, texts, text);
  return found
    ? { ok: true, citation: citationOf(doc, spanIds) }
    : { ok: false, reason: 'VALUE_NOT_IN_SPANS' };
}
