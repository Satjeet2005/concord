/**
 * From what the model returned to the fields we store: ground every value in the spans it cited,
 * normalise it, derive absent tax totals from HSN rows, and apply the PRD policy for fields that
 * failed (PRD "Extraction and grounding"). Pure: no model, no storage. The repair call itself lives
 * in the Worker; this module says which fields need it and applies what comes back.
 */
import {
  type Citation,
  citationOf,
  FIELD_KINDS,
  type FieldKind,
  type GroundFailure,
  ground,
  type NullBut,
} from './ground';
import {
  normaliseAmount,
  normaliseDate,
  normaliseGstinText,
  normaliseInvoiceNumber,
  normalisePlaceOfSupply,
  normaliseQuantity,
  normaliseRate,
} from './normalise';
import { impliedSingleRate } from './rules/implied-rate';
import { LINE_TOLERANCE_PT, type ParsedDocument, type Span } from './spans';

export const HEADER_FIELDS = [
  'invoiceNumber',
  'invoiceDate',
  'poNumber',
  'supplierName',
  'supplierGstin',
  'buyerGstin',
  'placeOfSupply',
  'bankAccount',
  'ifsc',
  'taxableTotal',
  'cgstTotal',
  'sgstTotal',
  'igstTotal',
  'grandTotal',
] as const;
export const LINE_FIELDS = [
  'description',
  'sku',
  'hsn',
  'quantity',
  'uom',
  'unitPrice',
  'gstRate',
  'lineTaxable',
  'taxAmount',
] as const;
export const HSN_FIELDS = ['hsn', 'taxable', 'rate', 'cgst', 'sgst', 'igst'] as const;

type HeaderField = (typeof HEADER_FIELDS)[number];
type LineField = (typeof LINE_FIELDS)[number];
type HsnField = (typeof HSN_FIELDS)[number];
export type Scope = 'header' | 'line' | 'hsn';

export const HSN_KINDS: Record<HsnField, FieldKind> = {
  hsn: 'text',
  taxable: 'amount',
  rate: 'rate',
  cgst: 'amount',
  sgst: 'amount',
  igst: 'amount',
};

/** A critical field that is unverified raises FIELD_UNVERIFIED. Confidence under this also does. */
export const CRITICAL_CONFIDENCE = 0.8;

const CRITICAL_HEADER = new Set<string>([
  'invoiceNumber',
  'invoiceDate',
  'supplierGstin',
  'taxableTotal',
  'cgstTotal',
  'sgstTotal',
  'igstTotal',
  'grandTotal',
]);
const CRITICAL_LINE = new Set<string>(['quantity', 'unitPrice']);

export const isCritical = (scope: Scope, field: string): boolean =>
  scope === 'header' ? CRITICAL_HEADER.has(field) : scope === 'line' && CRITICAL_LINE.has(field);

export interface CitedIn {
  value: string | null;
  spanIds: number[];
  confidence: number;
}
export type ExtractionIn = Record<HeaderField, CitedIn> & {
  lines: Array<Record<LineField, CitedIn>>;
  hsnRows: Array<Record<HsnField, CitedIn>>;
};

export type FieldFailure =
  GroundFailure | NullBut | 'LOW_CONFIDENCE' | 'DERIVED_ROW_UNGROUNDED' | 'PAYEE_MISSING';

export interface GroundedField {
  /** `header.invoiceNumber`, `line.2.quantity`, `hsn.1.cgst` (lines and rows count from 1). */
  key: string;
  scope: Scope;
  /** Line number or HSN row number; 0 for a header field. */
  index: number;
  field: string;
  raw: string | null;
  /** Canonical value: integer paise, milli-units, basis points, an ISO date, or normalised text. */
  norm: string | number | null;
  spanIds: number[];
  confidence: number;
  grounded: boolean;
  reason?: FieldFailure;
  citation: Citation[];
  /** Summed by code from other cited fields (an invoice-level tax total from HSN rows). */
  derived: boolean;
  /** A failed non-critical field, set to null so no ungrounded value can sit on a ready invoice. */
  dropped: boolean;
  critical: boolean;
}

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();
const compact = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

function normalise(
  scope: Scope,
  field: string,
  kind: FieldKind,
  raw: string,
): string | number | null {
  switch (kind) {
    case 'amount': {
      const r = normaliseAmount(raw);
      return r.ok ? r.value : null;
    }
    case 'quantity': {
      const r = normaliseQuantity(raw);
      return r.ok ? r.value.milli : null;
    }
    case 'date': {
      const r = normaliseDate(raw);
      return r.ok ? r.value : null;
    }
    case 'rate': {
      const r = normaliseRate(raw);
      return r.ok ? r.value : null;
    }
    case 'text':
      break;
  }
  if (scope === 'header') {
    if (field === 'invoiceNumber') {
      const r = normaliseInvoiceNumber(raw);
      return r.ok ? r.value : compact(raw);
    }
    if (field === 'supplierGstin' || field === 'buyerGstin') {
      const r = normaliseGstinText(raw);
      return r.ok ? r.value : compact(raw);
    }
    if (field === 'placeOfSupply') {
      const r = normalisePlaceOfSupply(raw);
      return r.ok ? r.value : tidy(raw);
    }
    if (field === 'ifsc' || field === 'bankAccount') return compact(raw);
  }
  if (field === 'uom') return tidy(raw).toUpperCase();
  return tidy(raw);
}

/**
 * The canonical value of a field a person typed (T-22). Same rules as extraction, so a corrected
 * value is stored the way an extracted one is. Null when the text is not a valid value of its kind
 * (an unreadable amount, a date that does not exist).
 */
export function normaliseField(
  scope: 'header' | 'line',
  field: string,
  raw: string,
): string | number | null {
  const kind = (FIELD_KINDS as Record<string, FieldKind>)[field];
  if (kind === undefined) return null;
  const known = scope === 'header' ? HEADER_FIELDS : LINE_FIELDS;
  if (!(known as readonly string[]).includes(field)) return null;
  const v = raw.trim();
  if (v === '') return null;
  return normalise(scope, field, kind, v);
}

function groundOne(
  doc: ParsedDocument,
  scope: Scope,
  index: number,
  field: string,
  kind: FieldKind,
  cited: CitedIn,
): GroundedField {
  const key = scope === 'header' ? `header.${field}` : `${scope}.${index}.${field}`;
  const res = ground({ kind, value: cited.value, spanIds: cited.spanIds, doc });
  const base = {
    key,
    scope,
    index,
    field,
    raw: cited.value,
    spanIds: cited.spanIds,
    confidence: cited.confidence,
    derived: false,
    dropped: false,
    critical: isCritical(scope, field),
  };
  if (!res.ok) {
    return { ...base, norm: null, grounded: false, reason: res.reason, citation: [] };
  }
  return {
    ...base,
    norm: cited.value === null ? null : normalise(scope, field, kind, cited.value),
    grounded: true,
    citation: res.citation,
  };
}

/** Ground and normalise every field the model returned. Nothing is derived or dropped yet. */
export function groundExtraction(ext: ExtractionIn, doc: ParsedDocument): GroundedField[] {
  const out: GroundedField[] = [];
  for (const f of HEADER_FIELDS) out.push(groundOne(doc, 'header', 0, f, FIELD_KINDS[f], ext[f]));
  ext.lines.forEach((line, i) => {
    for (const f of LINE_FIELDS)
      out.push(groundOne(doc, 'line', i + 1, f, FIELD_KINDS[f], line[f]));
  });
  ext.hsnRows.forEach((r, i) => {
    for (const f of HSN_FIELDS) out.push(groundOne(doc, 'hsn', i + 1, f, HSN_KINDS[f], r[f]));
  });
  return out;
}

/** Fields that failed grounding: the ones that go back to the model once for repair. */
export const failedFields = (fields: GroundedField[]): GroundedField[] =>
  fields.filter((f) => !f.grounded);

/** Critical fields that are not verified: each one raises FIELD_UNVERIFIED. */
export const unverifiedFields = (fields: GroundedField[]): GroundedField[] =>
  fields.filter((f) => f.critical && !f.grounded);

const TAX_TOTALS = [
  ['cgst', 'cgstTotal'],
  ['sgst', 'sgstTotal'],
  ['igst', 'igstTotal'],
] as const;

function deriveTotals(fields: GroundedField[], doc: ParsedDocument): GroundedField[] {
  return fields.map((f) => {
    const col = TAX_TOTALS.find(([, total]) => f.scope === 'header' && f.field === total)?.[0];
    if (!col || f.raw !== null || f.spanIds.length > 0) return f;
    const rows = fields.filter((r) => r.scope === 'hsn' && r.field === col);
    if (rows.length === 0) return f;
    const spanIds = [...new Set(rows.flatMap((r) => r.spanIds))].sort((a, b) => a - b);
    const complete = rows.every((r) => r.grounded && typeof r.norm === 'number');
    return {
      ...f,
      norm: rows.reduce((sum, r) => sum + (typeof r.norm === 'number' ? r.norm : 0), 0),
      spanIds,
      confidence: Math.min(...rows.map((r) => r.confidence)),
      grounded: complete,
      ...(complete ? {} : { reason: 'DERIVED_ROW_UNGROUNDED' as const }),
      citation: citationOf(doc, spanIds),
      derived: true,
    };
  });
}

export interface FinishPolicy {
  /** `taxRoundingPaise` from the AP policy: the tolerance for the implied-rate check. */
  taxRoundingPaise: number;
  /**
   * The vendor master holds a bank account for this invoice's vendor. Then the invoice's bank
   * account and IFSC are critical: BANK_CHANGED cannot be evaluated without them, so a null
   * value must not pass as "nothing printed".
   */
  vendorHasBank?: boolean;
}

const PAYEE_FIELDS = new Set(['bankAccount', 'ifsc']);

/** Labels that name a critical total on the page. The label must be a whole word. */
const TOTAL_LABELS: Record<string, RegExp> = {
  cgstTotal: /\bcgst\b/i,
  sgstTotal: /\bsgst\b/i,
  igstTotal: /\bigst\b/i,
  grandTotal: /\b(?:grand total|invoice total|net payable|total payable)\b/i,
};
const PRINTED_AMOUNT = /^\s*(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:\/-|INR|only)?\s*$/i;

/**
 * True when the text prints a non-zero amount for `field` on the label's own row: in the label's
 * span after a colon ("Output CGST: Rs.152.10") or in a span to its right. A column heading with
 * its amounts on later rows, and a printed zero, do not count.
 */
function printedAmount(doc: ParsedDocument, field: string): boolean {
  const label = TOTAL_LABELS[field];
  if (!label) return false;
  const nonZero = (text: string): boolean => {
    const m = PRINTED_AMOUNT.exec(text);
    return m?.[1] !== undefined && /[1-9]/.test(m[1]);
  };
  return doc.spans.some((l) => {
    if (!label.test(l.text)) return false;
    const colon = l.text.lastIndexOf(':');
    if (colon >= 0 && nonZero(l.text.slice(colon + 1))) return true;
    return doc.spans.some(
      (a) =>
        a.id !== l.id &&
        a.page === l.page &&
        a.x > l.x &&
        Math.abs(a.y + a.h - (l.y + l.h)) <= LINE_TOLERANCE_PT &&
        nonZero(a.text),
    );
  });
}

/**
 * An invoice that prints no GST rate on any line (the tally layout) gets one from its tax total:
 * if Sigma tax / Sigma taxable is exactly one valid slab on the invoice date, every line's rate is
 * that slab, `derived`, citing the tax-total and line-taxable spans. Nothing is derived when a line
 * prints a rate, an input is missing or not grounded, or no single slab fits (a multi-rate invoice
 * is checked against the PO by `gstRateFromTotals`).
 */
function deriveLineRates(
  fields: GroundedField[],
  doc: ParsedDocument,
  policy: FinishPolicy,
): GroundedField[] {
  const rates = fields.filter((f) => f.scope === 'line' && f.field === 'gstRate');
  if (rates.length === 0 || rates.some((f) => f.raw !== null || f.spanIds.length > 0))
    return fields;
  const date = fields.find((f) => f.key === 'header.invoiceDate');
  const taxes = fields.filter(
    (f) => f.scope === 'header' && ['cgstTotal', 'sgstTotal', 'igstTotal'].includes(f.field),
  );
  const taxables = fields.filter((f) => f.scope === 'line' && f.field === 'lineTaxable');
  const inputs = [...taxes.filter((f) => f.norm !== null), ...taxables];
  const usable =
    typeof date?.norm === 'string' &&
    date.grounded &&
    taxables.length === rates.length &&
    taxables.every((f) => typeof f.norm === 'number') &&
    taxes.some((f) => typeof f.norm === 'number') &&
    inputs.every((f) => f.grounded);
  if (!usable) return fields;
  const rate = impliedSingleRate({
    invoiceDate: date.norm as string,
    taxablePaise: taxables.reduce((n, f) => n + (f.norm as number), 0),
    taxPaise: taxes.reduce((n, f) => n + (typeof f.norm === 'number' ? f.norm : 0), 0),
    tolerancePaise: policy.taxRoundingPaise,
  });
  if (rate === null) return fields;
  const spanIds = [...new Set(inputs.flatMap((f) => f.spanIds))].sort((a, b) => a - b);
  const citation = citationOf(doc, spanIds);
  const confidence = Math.min(...inputs.map((f) => f.confidence));
  return fields.map((f) =>
    f.scope === 'line' && f.field === 'gstRate'
      ? { ...f, norm: rate, spanIds, confidence, citation, derived: true }
      : f,
  );
}

/**
 * After the repair call (or when nothing needed repair): derive absent tax totals, then apply the
 * policy. A critical field under CRITICAL_CONFIDENCE is unverified even if it grounds; a failed
 * non-critical field becomes null; a failed critical field stays, ungrounded.
 */
export function finishExtraction(
  fields: GroundedField[],
  doc: ParsedDocument,
  policy?: FinishPolicy,
): GroundedField[] {
  const withTotals = deriveTotals(fields, doc);
  const withRates = policy ? deriveLineRates(withTotals, doc, policy) : withTotals;
  const payee = policy?.vendorHasBank === true;
  return withRates.map((g) => {
    const isPayee = payee && g.scope === 'header' && PAYEE_FIELDS.has(g.field);
    const f = isPayee ? { ...g, critical: true } : g;
    if (isPayee && f.grounded && f.norm === null) {
      return { ...f, grounded: false, reason: 'PAYEE_MISSING' as const };
    }
    if (
      f.grounded &&
      f.critical &&
      f.scope === 'header' &&
      f.norm === null &&
      f.spanIds.length === 0 &&
      printedAmount(doc, f.field)
    ) {
      return { ...f, grounded: false, reason: 'NULL_BUT_PRINTED' as const };
    }
    if (f.grounded && f.critical && f.confidence < CRITICAL_CONFIDENCE) {
      return { ...f, grounded: false, reason: 'LOW_CONFIDENCE' as const };
    }
    if (!f.grounded && !f.critical) {
      return {
        ...f,
        raw: null,
        norm: null,
        spanIds: [],
        citation: [],
        grounded: true,
        dropped: true,
      };
    }
    return f;
  });
}

function parseRef(ref: string): { scope: Scope; index: number; field: string } | null {
  const h = /^header\.(\w+)$/.exec(ref);
  if (h?.[1] && (HEADER_FIELDS as readonly string[]).includes(h[1])) {
    return { scope: 'header', index: 0, field: h[1] };
  }
  const m = /^(line|hsn)\.(\d+)\.(\w+)$/.exec(ref);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const scope = m[1] as 'line' | 'hsn';
  const names: readonly string[] = scope === 'line' ? LINE_FIELDS : HSN_FIELDS;
  return names.includes(m[3]) ? { scope, index: Number(m[2]), field: m[3] } : null;
}

/** Puts the repaired values back, only for the refs that were asked for. Returns a new extraction. */
export function applyRepair(
  ext: ExtractionIn,
  requested: string[],
  repaired: Array<{ ref: string; value: string | null; spanIds: number[]; confidence: number }>,
): ExtractionIn {
  const out: ExtractionIn = JSON.parse(JSON.stringify(ext));
  const asked = new Set(requested);
  for (const r of repaired) {
    if (!asked.has(r.ref)) continue;
    const at = parseRef(r.ref);
    if (!at) continue;
    const cited: CitedIn = { value: r.value, spanIds: r.spanIds, confidence: r.confidence };
    if (at.scope === 'header') (out as Record<string, unknown>)[at.field] = cited;
    else {
      const rows = (at.scope === 'line' ? out.lines : out.hsnRows) as Array<
        Record<string, CitedIn>
      >;
      const row = rows[at.index - 1];
      if (row) row[at.field] = cited;
    }
  }
  return out;
}

interface VisualLine {
  page: number;
  no: number;
  spans: Span[];
}

/** Consecutive spans on one baseline (within 2 points) form a line; lines count from 1 per page. */
function visualLines(doc: ParsedDocument): VisualLine[] {
  const lines: VisualLine[] = [];
  let lastBase = Number.NaN;
  for (const s of doc.spans) {
    const base = s.y + s.h;
    const last = lines[lines.length - 1];
    if (last && last.page === s.page && Math.abs(base - lastBase) < 2) last.spans.push(s);
    else {
      const no = last && last.page === s.page ? last.no + 1 : 1;
      lines.push({ page: s.page, no, spans: [s] });
      lastBase = base;
    }
  }
  return lines;
}

/**
 * The text the model reads: spans grouped by visual line, each printed with its id.
 * `aroundSpanIds` limits it to the lines holding those spans and `radius` lines either side;
 * with no ids it prints everything.
 */
export function formatSpanLines(
  doc: ParsedDocument,
  opts: { aroundSpanIds?: number[]; radius?: number } = {},
): string {
  const lines = visualLines(doc);
  const around = new Set(opts.aroundSpanIds ?? []);
  const keep = new Set<VisualLine>();
  const hits = lines.filter((l) => l.spans.some((s) => around.has(s.id)));
  if (hits.length === 0) for (const l of lines) keep.add(l);
  for (const h of hits) {
    for (const l of lines) {
      if (l.page === h.page && Math.abs(l.no - h.no) <= (opts.radius ?? 2)) keep.add(l);
    }
  }
  const out: string[] = [];
  let page = 0;
  for (const l of lines) {
    if (!keep.has(l)) continue;
    if (l.page !== page) {
      page = l.page;
      out.push(`[page ${page}]`);
    }
    out.push(
      `L${String(l.no).padStart(2, '0')}  ${l.spans.map((s) => `#${s.id} ${s.text}`).join('  |  ')}`,
    );
  }
  return out.join('\n');
}
