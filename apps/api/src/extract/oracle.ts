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

/** Spans of the line item rows: from the row holding the SKU to just before the next line's SKU. */
function lineSpans(doc: ParsedDocument, label: InvoiceLabel, i: number): Span[] {
  const anchor = (n: number) => squash(label.lines[n]?.sku ?? label.lines[n]?.description ?? '');
  const start = doc.spans.find((s) => squash(s.text).includes(anchor(i)));
  if (!start) return [];
  const next = label.lines[i + 1]
    ? doc.spans.find((s) => s.id > start.id && squash(s.text).includes(anchor(i + 1)))
    : undefined;
  return doc.spans
    .filter((s) => s.id >= start.id && (!next || s.id < next.id) && s.page === start.page)
    .slice(0, 40);
}

export function oracleExtraction(doc: ParsedDocument, label: InvoiceLabel): unknown {
  const f = label.fields;
  const taxTotal = (paise: number) => (paise === 0 ? nul : findNumber(doc, paise, amount));
  const lines = label.lines.map((l, i) => {
    const row = lineSpans(doc, label, i);
    return {
      description: findText(doc, l.description),
      sku: findText(doc, l.sku),
      hsn: findText(doc, l.hsn),
      quantity: findNumber(
        doc,
        l.qtyMilli,
        (t) => {
          const r = normaliseQuantity(t);
          return r.ok ? r.value.milli : null;
        },
        row,
      ),
      uom: findText(doc, l.uom),
      unitPrice: findNumber(doc, l.unitPricePaise, amount, row),
      gstRate: (() => {
        for (const s of row) {
          const m = s.text.match(/\d+(?:\.\d+)?\s*%/g) ?? [];
          for (const t of m) {
            const r = normaliseRate(t);
            if (r.ok && r.value === l.gstRateBp)
              return { value: t, spanIds: [s.id], confidence: 0.99 };
          }
        }
        return nul;
      })(),
      lineTaxable: findNumber(doc, l.taxablePaise, amount, row),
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
    hsnRows: [],
  };
}

/** A mock model that answers an extraction call from `current()`, and a repair call with nothing. */
export function oracleModel(
  current: () => { doc: ParsedDocument; label: InvoiceLabel } | undefined,
) {
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      const isRepair = JSON.stringify(options.prompt).includes('correcting some fields');
      const cur = current();
      const body = isRepair || !cur ? { fields: [] } : oracleExtraction(cur.doc, cur.label);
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
