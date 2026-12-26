import {
  type GroundedField,
  normaliseGstinText,
  normaliseInvoiceNumber,
  normalisePlaceOfSupply,
  unverifiedFields,
} from '@concord/core';
import type { ExtractResult, ExtractStats, RawAnswers } from './extract-invoice';

/** The part of datagen `labels/{case}.json` an invoice is scored against. */
export interface InvoiceLabel {
  fields: {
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
  };
  lines: Array<{
    /** Null when the invoice prints no item code. */
    sku: string | null;
    hsn: string | null;
    description: string;
    uom: string;
    qtyMilli: number;
    unitPricePaise: number;
    taxablePaise: number;
    gstRateBp: number;
    taxPaise: number;
  }>;
}

/**
 * Labelled values the layout never prints, so no reader can read them off the page. When the
 * extraction still produces a value (a rate derived from the tax total, decision 0026) the value is
 * scored like any other, so a wrong derived rate counts. When it produces nothing (a multi-rate
 * invoice has no single rate to derive) the field is left out of the accuracy denominator and
 * listed in the report. Each entry is backed by a test over every dev
 * invoice of the layout (`parse-dataset.test.ts`).
 */
export const NOT_PRINTED: ReadonlyArray<{ layout: string; name: string; why: string }> = [
  {
    layout: 'tally',
    name: 'line.gstRate',
    why: 'the tally layout prints no GST rate per line, and on a multi-rate invoice no single rate can be derived from the tax total (path 2 checks it against the PO instead)',
  },
];
/**
 * `line.taxAmount` is optional (T-17b): a row that prints no single tax figure has nothing to read,
 * so a null is left out of the denominator, while a value the model does give is scored.
 */
export const OPTIONAL_LINE_FIELD = 'line.taxAmount';
const OPTIONAL_WHY =
  'optional: the row prints no single line tax figure (CGST, SGST or IGST columns, or none); a value that is given is scored';
export const isNotPrinted = (layout: string, name: string): boolean =>
  name === OPTIONAL_LINE_FIELD || NOT_PRINTED.some((n) => n.layout === layout && n.name === name);

export interface FieldScore {
  /** `header.invoiceNumber` or `line.2.quantity`. */
  key: string;
  /** Same without the line number: `header.invoiceNumber`, `line.quantity`. */
  name: string;
  expected: string | number | null;
  actual: string | number | null;
  ok: boolean;
  /** Not printed by this layout: not counted (see NOT_PRINTED). */
  excluded?: boolean;
}

const compact = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
const same = (a: string | number | null, b: string | number | null): boolean => a === b;

/** What `norm` should be for a labelled header value (same normalisers the extraction uses). */
function expectedHeader(f: InvoiceLabel['fields']): Record<string, string | number | null> {
  const inv = normaliseInvoiceNumber(f.invoice_number);
  const pos = normalisePlaceOfSupply(f.place_of_supply);
  const gs = normaliseGstinText(f.supplier_gstin);
  const gb = normaliseGstinText(f.buyer_gstin);
  return {
    invoiceNumber: inv.ok ? inv.value : compact(f.invoice_number),
    invoiceDate: f.invoice_date,
    poNumber: f.po_number === null || f.po_number === '' ? null : tidy(f.po_number),
    supplierName: tidy(f.supplier_name),
    supplierGstin: gs.ok ? gs.value : compact(f.supplier_gstin),
    buyerGstin: gb.ok ? gb.value : compact(f.buyer_gstin),
    placeOfSupply: pos.ok ? pos.value : tidy(f.place_of_supply),
    bankAccount: compact(f.bank_account),
    ifsc: compact(f.ifsc),
    taxableTotal: f.taxable_paise,
    cgstTotal: f.cgst_paise,
    sgstTotal: f.sgst_paise,
    igstTotal: f.igst_paise,
    grandTotal: f.total_paise,
  };
}

const actualText = (name: string, v: string | number | null): string | number | null => {
  if (typeof v !== 'string') return v;
  if (['poNumber', 'supplierName', 'description', 'sku'].includes(name)) return tidy(v);
  return v;
};

/**
 * Scores the finished fields of one invoice against its label. Compared: the 14 header fields and
 * 8 fields per labelled line (lines by printed order). A tax total of 0 counts as right when the
 * invoice does not print it (null). Fields in the extraction that the label does not have (extra
 * lines, HSN rows) are not scored.
 */
export function scoreInvoice(
  fields: GroundedField[],
  label: InvoiceLabel,
  layout = '',
): FieldScore[] {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const out: FieldScore[] = [];
  const get = (key: string) => byKey.get(key)?.norm ?? null;

  for (const [name, expected] of Object.entries(expectedHeader(label.fields))) {
    const actual = actualText(name, get(`header.${name}`));
    const zeroOk = /^(cgst|sgst|igst)Total$/.test(name) && expected === 0 && actual === null;
    out.push({
      key: `header.${name}`,
      name: `header.${name}`,
      expected,
      actual,
      ok: zeroOk || same(expected, actual),
    });
  }
  label.lines.forEach((l, i) => {
    const n = i + 1;
    const expected: Record<string, string | number | null> = {
      description: tidy(l.description),
      sku: l.sku === null ? null : tidy(l.sku),
      hsn: l.hsn,
      quantity: l.qtyMilli,
      uom: l.uom.toUpperCase(),
      unitPrice: l.unitPricePaise,
      gstRate: l.gstRateBp,
      lineTaxable: l.taxablePaise,
      taxAmount: l.taxPaise,
    };
    for (const [name, exp] of Object.entries(expected)) {
      const act = actualText(name, get(`line.${n}.${name}`));
      const ok =
        name === 'hsn' && typeof act === 'string' && exp !== null
          ? compact(act) === compact(String(exp))
          : same(exp, act);
      out.push({
        key: `line.${n}.${name}`,
        name: `line.${name}`,
        expected: exp,
        actual: act,
        ok,
        ...(act === null && isNotPrinted(layout, `line.${name}`) ? { excluded: true } : {}),
      });
    }
  });
  return out;
}

/**
 * The T-17 invariant, word for word from the PRD: every field that failed grounding is either a
 * critical field that raises FIELD_UNVERIFIED (so the invoice is not `ready`) or was set to null
 * (and then reads as grounded). This returns the keys of fields that are neither, any field and
 * any invoice. An invoice with none of these and no unverified field is `ready` with every field
 * grounded.
 */
export const ungroundedWithoutException = (fields: GroundedField[]): GroundedField[] => {
  const raised = new Set(unverifiedFields(fields).map((f) => f.key));
  return fields.filter((f) => !f.grounded && !raised.has(f.key));
};

export interface InvoiceResult {
  caseId: string;
  docFile: string;
  layout: string;
  injections: string[];
  scores: FieldScore[];
  stats: ExtractStats;
  /** Critical fields that are not verified: each raises FIELD_UNVERIFIED. */
  unverified: string[];
  /** Every field with grounded = false after the policy. */
  ungrounded: string[];
  /** Ungrounded fields that raise no FIELD_UNVERIFIED and were not nulled: must be empty. */
  invariantViolations: string[];
  /** The model's answers before grounding, so the run can be re-scored with no provider request. */
  raw: RawAnswers;
  /** The values that came out of grounding and the policy, as the pipeline would store them. */
  extracted: ExtractedField[];
}

export interface ExtractedField {
  key: string;
  raw: string | null;
  norm: string | number | null;
  grounded: boolean;
  reason?: string;
  derived: boolean;
  dropped: boolean;
  critical: boolean;
  confidence: number;
}

/** One scored invoice, ready for `buildReport`. */
export function resultOf(
  where: { caseId: string; docFile: string; layout: string; injections: string[] },
  label: InvoiceLabel,
  extraction: ExtractResult,
): InvoiceResult {
  return {
    ...where,
    scores: scoreInvoice(extraction.fields, label, where.layout),
    stats: extraction.stats,
    unverified: unverifiedFields(extraction.fields).map((f) => f.key),
    invariantViolations: ungroundedWithoutException(extraction.fields).map((f) => f.key),
    ungrounded: extraction.fields.filter((f) => !f.grounded).map((f) => f.key),
    raw: extraction.raw,
    extracted: extraction.fields.map((f) => ({
      key: f.key,
      raw: f.raw,
      norm: f.norm,
      grounded: f.grounded,
      ...(f.reason ? { reason: f.reason } : {}),
      derived: f.derived,
      dropped: f.dropped,
      critical: f.critical,
      confidence: f.confidence,
    })),
  };
}

export interface Bucket {
  correct: number;
  total: number;
}
const rate = (b: Bucket): number => (b.total === 0 ? 1 : b.correct / b.total);

export interface Report {
  invoices: number;
  overall: Bucket & { accuracy: number };
  perField: Array<Bucket & { name: string; accuracy: number }>;
  perLayout: Array<Bucket & { layout: string; invoices: number; accuracy: number }>;
  groundedRate: { returned: number; grounded: number; rate: number };
  repair: {
    invoicesRepaired: number;
    fieldsFailed: number;
    fieldsRepaired: number;
    fieldsStillFailed: number;
  };
  unverifiedInvoices: number;
  /** Invoices with no FIELD_UNVERIFIED (they would be `ready`) and how many ungrounded fields sit on them. */
  readyInvoices: { count: number; ungroundedFields: number };
  invariantViolations: string[];
  /** Fields left out of every accuracy figure above, with how many were skipped and why. */
  excluded: Array<{ layout: string; name: string; count: number; why: string }>;
  requests: { calls: number; cacheHits: number; inputTokens: number; outputTokens: number };
  topFailing: Array<{
    name: string;
    wrong: number;
    examples: Array<{ caseId: string; key: string; expected: unknown; actual: unknown }>;
  }>;
}

export function buildReport(results: InvoiceResult[], topN = 8): Report {
  const add = (m: Map<string, Bucket>, k: string, ok: boolean) => {
    const b = m.get(k) ?? { correct: 0, total: 0 };
    b.total++;
    if (ok) b.correct++;
    m.set(k, b);
  };
  const perField = new Map<string, Bucket>();
  const perLayout = new Map<string, Bucket & { invoices: number }>();
  const wrong = new Map<
    string,
    Array<{ caseId: string; key: string; expected: unknown; actual: unknown }>
  >();
  const overall: Bucket = { correct: 0, total: 0 };
  const grounded = { returned: 0, grounded: 0 };
  const repair = { invoicesRepaired: 0, fieldsFailed: 0, fieldsRepaired: 0, fieldsStillFailed: 0 };
  const requests = { calls: 0, cacheHits: 0, inputTokens: 0, outputTokens: 0 };
  const violations: string[] = [];
  let unverifiedInvoices = 0;
  const skipped = new Map<string, number>();
  const ready = { count: 0, ungroundedFields: 0 };

  for (const r of results) {
    const lay = perLayout.get(r.layout) ?? { correct: 0, total: 0, invoices: 0 };
    lay.invoices++;
    for (const s of r.scores) {
      if (s.excluded) {
        const k = `${r.layout}|${s.name}`;
        skipped.set(k, (skipped.get(k) ?? 0) + 1);
        continue;
      }
      overall.total++;
      lay.total++;
      if (s.ok) {
        overall.correct++;
        lay.correct++;
      } else {
        const list = wrong.get(s.name) ?? [];
        list.push({
          caseId: `${r.caseId}/${r.docFile}`,
          key: s.key,
          expected: s.expected,
          actual: s.actual,
        });
        wrong.set(s.name, list);
      }
      add(perField, s.name, s.ok);
    }
    perLayout.set(r.layout, lay);
    grounded.returned += r.stats.returned;
    grounded.grounded += r.stats.groundedFirstPass;
    if (r.stats.failedBeforeRepair.length > 0) repair.invoicesRepaired++;
    repair.fieldsFailed += r.stats.failedBeforeRepair.length;
    repair.fieldsRepaired += r.stats.repaired;
    repair.fieldsStillFailed += r.stats.stillFailed.length;
    requests.calls += r.stats.calls;
    requests.cacheHits += r.stats.cacheHits;
    requests.inputTokens += r.stats.inputTokens;
    requests.outputTokens += r.stats.outputTokens;
    if (r.unverified.length > 0) unverifiedInvoices++;
    else {
      ready.count++;
      ready.ungroundedFields += r.ungrounded.length;
    }
    for (const v of r.invariantViolations) violations.push(`${r.caseId}/${r.docFile}: ${v}`);
  }

  return {
    invoices: results.length,
    overall: { ...overall, accuracy: rate(overall) },
    perField: [...perField]
      .map(([name, b]) => ({ name, ...b, accuracy: rate(b) }))
      .sort((a, b) => a.accuracy - b.accuracy || a.name.localeCompare(b.name)),
    perLayout: [...perLayout]
      .map(([layout, b]) => ({ layout, ...b, accuracy: rate(b) }))
      .sort((a, b) => a.layout.localeCompare(b.layout)),
    groundedRate: {
      ...grounded,
      rate: grounded.returned === 0 ? 1 : grounded.grounded / grounded.returned,
    },
    repair,
    unverifiedInvoices,
    readyInvoices: ready,
    invariantViolations: violations,
    excluded: [...skipped].map(([k, count]) => {
      const [layout = '', name = ''] = k.split('|');
      return {
        layout,
        name,
        count,
        why:
          name === OPTIONAL_LINE_FIELD
            ? OPTIONAL_WHY
            : (NOT_PRINTED.find((n) => n.layout === layout && n.name === name)?.why ?? ''),
      };
    }),
    requests,
    topFailing: [...wrong]
      .map(([name, list]) => ({ name, wrong: list.length, examples: list.slice(0, 3) }))
      .sort((a, b) => b.wrong - a.wrong || a.name.localeCompare(b.name))
      .slice(0, topN),
  };
}

/**
 * The T-17 gate (PRD Done-when): field accuracy at least 0.95, and no ungrounded field on a `ready`
 * invoice: every field that failed grounding either raises FIELD_UNVERIFIED or was nulled.
 */
export const GATE_ACCURACY = 0.95;
export const gatePassed = (r: Report): boolean =>
  r.overall.accuracy >= GATE_ACCURACY &&
  r.invariantViolations.length === 0 &&
  r.readyInvoices.ungroundedFields === 0;
