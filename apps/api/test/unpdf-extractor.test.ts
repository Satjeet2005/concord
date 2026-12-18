import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSpans, spanText } from '@concord/core';
import { describe, expect, it } from 'vitest';
import { PdfReadError } from '../src/parse/extractor';
import { parseBytes } from '../src/parse/parse-document';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import labels from './fixtures/parse/labels.json';
import { type HeaderFields, hsnColumnSums, missingHeaderValues } from './helpers/labels-in-text';

const dir = join(import.meta.dirname, 'fixtures/parse');
const extractor = new UnpdfExtractor();
const landscape = labels.landscape_hsn.fields;
const layouts = Object.keys(labels) as Array<keyof typeof labels>;

describe('UnpdfExtractor on one real invoice per layout', () => {
  it.each(layouts)('%s: every labelled header value is in the joined span text', async (layout) => {
    const bytes = new Uint8Array(readFileSync(join(dir, `${layout}.pdf`)));
    const r = await parseBytes('doc_1', bytes, extractor);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = spanText(r.doc);
    expect(missingHeaderValues(labels[layout].fields as HeaderFields, text)).toEqual([]);
    // Span ids run 1..n and no span is over the cap
    expect(r.doc.spans.map((s) => s.id)).toEqual(r.doc.spans.map((_, i) => i + 1));
    expect(Math.max(...r.doc.spans.map((s) => s.text.length))).toBeLessThanOrEqual(120);
  });

  it('does not let pdf.js take over the caller’s buffer (it can be parsed twice)', async () => {
    const bytes = new Uint8Array(readFileSync(join(dir, 'classic.pdf')));
    await extractor.extract(bytes);
    expect(bytes.byteLength).toBeGreaterThan(0);
    const again = await extractor.extract(bytes);
    expect(again.length).toBe(1);
  });

  it('turns a truncated or garbage file into PdfReadError', async () => {
    const bytes = new Uint8Array(readFileSync(join(dir, 'classic.pdf')));
    await expect(extractor.extract(bytes.slice(0, 300))).rejects.toBeInstanceOf(PdfReadError);
    await expect(
      extractor.extract(new TextEncoder().encode('%PDF-1.4 not really')),
    ).rejects.toBeInstanceOf(PdfReadError);
  });

  it('spans are in reading order: the title line comes before the table', async () => {
    const pages = await extractor.extract(new Uint8Array(readFileSync(join(dir, 'classic.pdf'))));
    const doc = buildSpans('d', pages);
    const idx = (needle: string) => doc.spans.findIndex((s) => s.text.includes(needle));
    expect(idx('TAX INVOICE')).toBeGreaterThanOrEqual(0);
    expect(idx('TAX INVOICE')).toBeLessThan(idx('GSTIN'));
  });
});

describe('missingHeaderValues', () => {
  const base: HeaderFields = {
    invoice_number: 'INV81',
    invoice_date: '2026-09-05',
    po_number: null,
    supplier_name: 'Dash Associates Ltd',
    supplier_gstin: '19MUZCD3602I1ZR',
    buyer_gstin: '27AAFCV9134M1ZQ',
    place_of_supply: '27',
    bank_account: '39898718565',
    ifsc: 'PUNB0UF6JTM',
    taxable_paise: 1738800,
    cgst_paise: 0,
    sgst_paise: 0,
    igst_paise: 443664,
    total_paise: 2182464,
  };
  const text = `Invoice No.: INV81 Invoice Date: 05/09/2026 Dash Associates Ltd GSTIN: 19MUZCD3602I1ZR
Buyer GSTIN: 27AAFCV9134M1ZQ Place of Supply: 27-Maharashtra A/c 39898718565 IFSC PUNB0UF6JTM
Taxable 17,388.00 IGST 4,436.64 Total 21,824.64`;
  it('finds a value printed in another date and amount format', () => {
    expect(missingHeaderValues(base, text.replace('21,824.64', '₹ 21,824.64'))).toEqual([]);
  });
  it('names each value that is absent', () => {
    expect(missingHeaderValues({ ...base, invoice_number: 'INV99' }, text)).toEqual([
      'invoice_number',
    ]);
    expect(missingHeaderValues({ ...base, invoice_date: '2026-09-06' }, text)).toContain(
      'invoice_date',
    );
    expect(missingHeaderValues({ ...base, igst_paise: 1 }, text)).toContain('igst_paise');
    expect(missingHeaderValues({ ...base, po_number: 'PO/26-27/0001' }, text)).toContain(
      'po_number',
    );
  });
  it('does not require a zero tax component to be printed', () => {
    expect(
      missingHeaderValues({ ...base, cgst_paise: 0 }, text.replace('IGST 4,436.64', '')),
    ).toContain('igst_paise');
    expect(missingHeaderValues({ ...base, igst_paise: 0 }, text)).not.toContain('igst_paise');
  });
});

describe('hsnColumnSums', () => {
  const table = `HSN / SAC Tax Summary
HSN Taxable Value Rate CGST SGST IGST Total Tax
2201 249 18% 22.41 22.41 0 44.82
8471 77837 18% 7005.33 7005.33 0 14010.66
Bank: A/c 1`;
  it('sums the printed per-HSN rows', () => {
    expect(hsnColumnSums(table)).toEqual({ cgst: 702774, sgst: 702774, igst: 0 });
  });
  it('is null when there is no such table or a row cannot be read', () => {
    expect(hsnColumnSums('Total 1.00')).toBeNull();
    expect(hsnColumnSums(table.replace('22.41 22.41', 'x 22.41'))).toBeNull();
  });
  it('lets a total that is only printed per HSN row count as found', () => {
    const f = { ...landscape, cgst_paise: 702774, sgst_paise: 702774 } as HeaderFields;
    expect(missingHeaderValues(f, `${table}\nInvoice No.: ${f.invoice_number}`)).not.toContain(
      'cgst_paise',
    );
    expect(missingHeaderValues({ ...f, cgst_paise: 702775 }, table)).toContain('cgst_paise');
  });
});
