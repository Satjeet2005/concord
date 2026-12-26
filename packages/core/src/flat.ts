/**
 * The wire format the model answers in: a flat list of `{ f, l, v, s, c }` entries instead of the
 * nested extraction. Gemini rejects a deeply nested schema with many nullable unions and bounds
 * ("too many states for serving"); a flat list of plain strings and numbers is accepted. This
 * module maps the list back to the nested `ExtractionIn` and reports what it could not use. Pure.
 *
 *  - `f`: `invoiceNumber` (header), `line.sku` (line item), `hsn.cgst` (HSN summary row)
 *  - `l`: 0 for a header field, else the 1-based line or HSN row number
 *  - `v`: the value as printed, "" when the invoice does not show it
 *  - `s`: ids of the spans it was read from (at most 6)
 *  - `c`: confidence from 0 to 1
 *
 * The limits the provider schema no longer states are enforced here.
 */
import type { CitedIn, ExtractionIn } from './extraction';
import { HEADER_FIELDS, HSN_FIELDS, LINE_FIELDS } from './extraction';

export interface FlatEntry {
  f: string;
  l: number;
  v: string;
  s: number[];
  c: number;
}

export const MAX_LINES = 50;
export const MAX_HSN_ROWS = 20;
export const MAX_SPANS = 6;

export type FlatIssueKind = 'DUPLICATE' | 'UNKNOWN_FIELD' | 'BAD_LINE_NO' | 'BAD_ENTRY';

export interface FlatIssue {
  kind: FlatIssueKind;
  /** The field this concerns, when it is a known one: it goes back to the model once for repair. */
  ref?: string;
  detail: string;
}

type Parsed =
  | { scope: 'header'; field: string; index: 0 }
  | { scope: 'line' | 'hsn'; field: string; index: number };

const HEADER = new Set<string>(HEADER_FIELDS);
const LINE = new Set<string>(LINE_FIELDS);
const HSN = new Set<string>(HSN_FIELDS);

function parse(f: string, l: number): Parsed | { error: FlatIssueKind } {
  if (HEADER.has(f))
    return l === 0 ? { scope: 'header', field: f, index: 0 } : { error: 'BAD_LINE_NO' };
  const m = /^(line|hsn)\.(\w+)$/.exec(f);
  const scope = m?.[1] as 'line' | 'hsn' | undefined;
  const field = m?.[2];
  if (!scope || !field || !(scope === 'line' ? LINE : HSN).has(field))
    return { error: 'UNKNOWN_FIELD' };
  const max = scope === 'line' ? MAX_LINES : MAX_HSN_ROWS;
  return Number.isInteger(l) && l >= 1 && l <= max
    ? { scope, field, index: l }
    : { error: 'BAD_LINE_NO' };
}

/** `invoiceNumber`, 0 gives `header.invoiceNumber`; `line.sku`, 4 gives `line.4.sku`; null if not a field. */
export function flatRef(f: string, l: number): string | null {
  const p = parse(f, l);
  if ('error' in p) return null;
  return p.scope === 'header' ? `header.${p.field}` : `${p.scope}.${p.index}.${p.field}`;
}

/** The wire name and number for a ref: `line.4.sku` gives `{ f: 'line.sku', l: 4 }`. Null for a bad ref. */
export function flatName(ref: string): { f: string; l: number } | null {
  const h = /^header\.(\w+)$/.exec(ref);
  if (h?.[1] && HEADER.has(h[1])) return { f: h[1], l: 0 };
  const m = /^(line|hsn)\.(\d+)\.(\w+)$/.exec(ref);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const f = `${m[1]}.${m[3]}`;
  const l = Number(m[2]);
  return 'error' in parse(f, l) ? null : { f, l };
}

const ABSENT: CitedIn = { value: null, spanIds: [], confidence: 1 };
const absent = (): CitedIn => ({ ...ABSENT, spanIds: [] });

function validEntry(e: FlatEntry): string | null {
  if (typeof e.v !== 'string') return 'v is not a string';
  if (!Array.isArray(e.s) || e.s.length > MAX_SPANS) return `s has more than ${MAX_SPANS} span ids`;
  if (!e.s.every((x) => Number.isInteger(x) && x >= 1))
    return 's has an id that is not a positive integer';
  if (typeof e.c !== 'number' || !(e.c >= 0 && e.c <= 1)) return 'c is not between 0 and 1';
  return null;
}

interface Sorted {
  good: Map<string, { p: Parsed; cited: CitedIn }>;
  issues: FlatIssue[];
}

function sort(entries: readonly FlatEntry[]): Sorted {
  const good = new Map<string, { p: Parsed; cited: CitedIn }>();
  const dupes = new Set<string>();
  const issues: FlatIssue[] = [];
  for (const e of entries) {
    const p = parse(e.f, e.l);
    if ('error' in p) {
      issues.push({ kind: p.error, detail: `entry f=${JSON.stringify(e.f)} l=${e.l} ignored` });
      continue;
    }
    const ref = p.scope === 'header' ? `header.${p.field}` : `${p.scope}.${p.index}.${p.field}`;
    const bad = validEntry(e);
    if (bad) {
      issues.push({ kind: 'BAD_ENTRY', ref, detail: bad });
      continue;
    }
    if (good.has(ref) || dupes.has(ref)) {
      good.delete(ref);
      if (!dupes.has(ref))
        issues.push({ kind: 'DUPLICATE', ref, detail: `${ref} was answered more than once` });
      dupes.add(ref);
      continue;
    }
    const cited: CitedIn =
      e.v === '' ? absent() : { value: e.v, spanIds: [...e.s], confidence: e.c };
    good.set(ref, { p, cited });
  }
  return { good, issues };
}

/** The model's flat list as an extraction (absent where it said nothing) and the entries it could not use. */
export function fromFlat(entries: readonly FlatEntry[]): {
  ext: ExtractionIn;
  issues: FlatIssue[];
} {
  const { good, issues } = sort(entries);
  const header = Object.fromEntries(HEADER_FIELDS.map((k) => [k, absent()])) as Record<
    string,
    CitedIn
  >;
  const lines: Array<Record<string, CitedIn>> = [];
  const rows: Array<Record<string, CitedIn>> = [];
  const row = (list: Array<Record<string, CitedIn>>, n: number, names: readonly string[]) => {
    while (list.length < n) list.push(Object.fromEntries(names.map((k) => [k, absent()])));
    return list[n - 1] as Record<string, CitedIn>;
  };
  for (const { p, cited } of good.values()) {
    if (p.scope === 'header') header[p.field] = cited;
    else if (p.scope === 'line') row(lines, p.index, LINE_FIELDS)[p.field] = cited;
    else row(rows, p.index, HSN_FIELDS)[p.field] = cited;
  }
  return { ext: { ...header, lines, hsnRows: rows } as unknown as ExtractionIn, issues };
}

/** A repair answer: corrections keyed by ref (the same keys as `GroundedField.key`). */
export function repairFromFlat(entries: readonly FlatEntry[]): {
  items: Array<{ ref: string; value: string | null; spanIds: number[]; confidence: number }>;
  issues: FlatIssue[];
} {
  const { good, issues } = sort(entries);
  return {
    items: [...good].map(([ref, { cited }]) => ({
      ref,
      value: cited.value,
      spanIds: cited.spanIds,
      confidence: cited.confidence,
    })),
    issues,
  };
}
