import {
  normaliseAmount,
  normaliseDate,
  normaliseQuantity,
  normaliseRate,
  type ParsedDocument,
  type Span,
} from '@concord/core';
import { MockLanguageModelV4 } from 'ai/test';
import type { InvoiceLabel } from './accuracy';

/**
 * A stand-in for the model that reads the answer from the labels and cites the spans that print it.
 * It makes no network calls, so `eval-extract --oracle` checks the whole path (parse, prompt,
 * schema, grounding, repair, scoring) at zero quota cost. It is a plumbing check, not an accuracy
 * measure: it can only find values the generator printed in a form it recognises.
 */
type Cited = { value: string | null; spanIds: number[]; confidence: number };
const nul: Cited = { value: null, spanIds: [], confidence: 1 };
const squash = (s: string) => s.replace(/\s+/g, '').toUpperCase();

function findText(doc: ParsedDocument, want: string | null, from = 0): Cited {
  if (want === null || want === '') return nul;
  const w = squash(want);
  const s = doc.spans.find((x) => x.id > from && squash(x.text).includes(w));
  return s ? { value: want, spanIds: [s.id], confidence: 0.99 } : nul;
}

const NUM = /\d[\d,]*(?:\.\d+)?/g;
function findNumber(
  doc: ParsedDocument,
  want: number,
  parse: (t: string) => number | null,
  spans: Span[] = doc.spans,
): Cited {
  for (const s of spans) {
    for (const t of s.text.match(NUM) ?? []) {
      if (parse(t) === want) return { value: t, spanIds: [s.id], confidence: 0.99 };
    }
  }
  return nul;
}
const amount = (t: string) => {
  const r = normaliseAmount(t);
  return r.ok ? r.value : null;
};

const DATES = [
  /\d{4}-\d{1,2}-\d{1,2}/g,
  /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/g,
  /\d{1,2}(?:st|nd|rd|th)?[ -][A-Za-z]{3,9}\.?,?[ -]\d{2,4}/g,
];
function findDate(doc: ParsedDocument, iso: string): Cited {
  for (const s of doc.spans) {
    for (const re of DATES) {
      for (const t of s.text.match(re) ?? []) {
        const r = normaliseDate(t);
        if (r.ok && r.value === iso) return { value: t, spanIds: [s.id], confidence: 0.99 };
      }
    }
  }
  return nul;
}

/**
 * Spans, in id order, whose joined text is exactly `want` (a description printed over several
 * lines). One span that contains it whole wins; otherwise up to 6 spans within 60 ids of each other.
 */
function cover(doc: ParsedDocument, want: string | null, lo: number, hi: number): Span[] {
  if (want === null || want === '') return [];
  const w = squash(want);
  const pool = doc.spans.filter((s) => s.id >= lo && s.id < hi);
  const whole = pool.find((s) => squash(s.text).includes(w));
  if (whole) return [whole];
  const parts = pool.filter((s) => {
    const q = squash(s.text);
    return q.length >= 2 && w.includes(q);
  });
  const walk = (pos: number, from: number, picked: Span[]): Span[] | null => {
    if (pos === w.length) return picked;
    if (picked.length === 6) return null;
    for (let j = from; j < parts.length; j++) {
      const s = parts[j];
      if (!s) continue;
      const first = picked[0];
      if (first && s.id - first.id > 60) break;
      if (w.startsWith(squash(s.text), pos)) {
        const r = walk(pos + squash(s.text).length, j + 1, [...picked, s]);
        if (r) return r;
      }
    }
    return null;
  };
  return walk(0, 0, []) ?? [];
}
const cited = (want: string | null, spans: Span[]): Cited =>
  want === null || spans.length === 0
    ? nul
    : { value: want, spanIds: spans.map((s) => s.id), confidence: 0.99 };

const END = Number.POSITIVE_INFINITY;

/** HSN / SAC summary rows (hsn, taxable, rate, cgst, sgst, igst, total tax), when the invoice has one. */
function hsnRows(doc: ParsedDocument): unknown[] {
  const at = doc.spans.findIndex((s) => s.text.includes('HSN / SAC Tax Summary'));
  const head = doc.spans.findIndex((s, k) => k > at && s.text.trim() === 'Total Tax');
  if (at < 0 || head < 0) return [];
  const rows: unknown[] = [];
  for (let k = head + 1; k + 6 < doc.spans.length; k += 7) {
    const r = doc.spans.slice(k, k + 7);
    if (!/^\d{4,8}$/.test(r[0]?.text.trim() ?? '')) break;
    const c = (s: Span | undefined): Cited =>
      s ? { value: s.text, spanIds: [s.id], confidence: 0.99 } : nul;
    rows.push({
      hsn: c(r[0]),
      taxable: c(r[1]),
      rate: c(r[2]),
      cgst: c(r[3]),
      sgst: c(r[4]),
      igst: c(r[5]),
    });
  }
  return rows;
}

const qty = (tok: string) => {
  const r = normaliseQuantity(tok);
  return r.ok ? r.value.milli : null;
};

export function oracleExtraction(doc: ParsedDocument, label: InvoiceLabel): unknown {
  const f = label.fields;
  const taxTotal = (paise: number) => (paise === 0 ? nul : findNumber(doc, paise, amount));

  // Per line: description and SKU pieces first (they may wrap over several lines and sit before
  // or after the row), then the rest of the fields from the spans between this line and the next.
  const pieces = label.lines.map(() => ({ desc: [] as Span[], sku: [] as Span[], start: END }));
  let lo = 0;
  label.lines.forEach((l, i) => {
    const p = pieces[i];
    if (!p) return;
    p.desc = cover(doc, l.description, lo, END);
    const upto = Math.max(...p.desc.map((s) => s.id), lo) + 60;
    p.sku = cover(doc, l.sku, Math.min(lo, ...p.desc.map((s) => s.id)), upto);
    const ids = [...p.desc, ...p.sku].map((s) => s.id);
    p.start = ids.length ? Math.min(...ids) : lo;
    lo = (ids.length ? Math.max(...ids) : lo) + 1;
  });
  const lines = label.lines.map((l, i) => {
    const p = pieces[i];
    const end = pieces[i + 1]?.start ?? END;
    const own = new Set([...(p?.desc ?? []), ...(p?.sku ?? [])].map((s) => s.id));
    const region = doc.spans.filter((s) => s.id >= (p?.start ?? 0) && s.id < end);
    const row = region.filter((s) => !own.has(s.id)).slice(0, 40);
    const first = (want: string | null) => cover(doc, want, p?.start ?? 0, end).slice(0, 1);
    return {
      description: cited(l.description, p?.desc ?? []),
      sku: cited(l.sku, p?.sku ?? []),
      hsn: cited(l.hsn, first(l.hsn)),
      quantity: findNumber(doc, l.qtyMilli, qty, row),
      uom: cited(l.uom, first(l.uom)),
      unitPrice: findNumber(doc, l.unitPricePaise, amount, row),
      gstRate: (() => {
        for (const s of row) {
          for (const tok of s.text.match(/\d+(?:\.\d+)?\s*%/g) ?? []) {
            const r = normaliseRate(tok);
            if (r.ok && r.value === l.gstRateBp)
              return { value: tok, spanIds: [s.id], confidence: 0.99 };
          }
        }
        return nul;
      })(),
      lineTaxable: findNumber(doc, l.taxablePaise, amount, row),
      // a "0%" span is not a tax amount of 0
      taxAmount: findNumber(
        doc,
        l.taxPaise,
        amount,
        row.filter((x) => !x.text.includes('%')),
      ),
    };
  });
  return {
    invoiceNumber: findText(doc, f.invoice_number),
    invoiceDate: findDate(doc, f.invoice_date),
    poNumber: findText(doc, f.po_number),
    supplierName: findText(doc, f.supplier_name),
    supplierGstin: findText(doc, f.supplier_gstin),
    buyerGstin: findText(doc, f.buyer_gstin),
    placeOfSupply: findText(doc, f.place_of_supply),
    bankAccount: findText(doc, f.bank_account),
    ifsc: findText(doc, f.ifsc),
    taxableTotal: findNumber(doc, f.taxable_paise, amount),
    cgstTotal: taxTotal(f.cgst_paise),
    sgstTotal: taxTotal(f.sgst_paise),
    igstTotal: taxTotal(f.igst_paise),
    grandTotal: findNumber(doc, f.total_paise, amount),
    lines,
    hsnRows: hsnRows(doc),
  };
}

type NestedCited = { value: string | null; spanIds: number[]; confidence: number };
type FlatRow = { f: string; l: number; v: string; s: number[]; c: number };

/** The nested extraction as the flat entry list the model answers with (decision 0027). */
function toFlat(ext: unknown): { entries: FlatRow[] } {
  const entries: FlatRow[] = [];
  const push = (f: string, l: number, c: NestedCited) =>
    entries.push({ f, l, v: c.value ?? '', s: c.spanIds, c: c.confidence });
  const o = ext as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    if (k === 'lines' || k === 'hsnRows') continue;
    push(k, 0, v as NestedCited);
  }
  (o.lines as Array<Record<string, NestedCited>>).forEach((row, i) => {
    for (const [k, v] of Object.entries(row)) push(`line.${k}`, i + 1, v);
  });
  (o.hsnRows as Array<Record<string, NestedCited>>).forEach((row, i) => {
    for (const [k, v] of Object.entries(row)) push(`hsn.${k}`, i + 1, v);
  });
  return { entries };
}

/** A mock model that answers an extraction call from `current()`, and a repair call with nothing. */
export function oracleModel(
  current: () => { doc: ParsedDocument; label: InvoiceLabel } | undefined,
) {
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      const isRepair = JSON.stringify(options.prompt).includes('correcting some fields');
      const cur = current();
      const body =
        isRepair || !cur ? { entries: [] } : toFlat(oracleExtraction(cur.doc, cur.label));
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(body) }],
        finishReason: { unified: 'stop' as const, raw: undefined },
        usage: {
          inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 0, text: 0, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
}
