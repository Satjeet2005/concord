import { describe, expect, it } from 'vitest';
import { type FlatEntry, flatName, flatRef, fromFlat, repairFromFlat } from '../src/flat';

const e = (f: string, l: number, v: string, s: number[] = [1], c = 0.9): FlatEntry => ({
  f,
  l,
  v,
  s,
  c,
});

describe('fromFlat', () => {
  it('maps header, line and HSN entries into the extraction, "" meaning absent', () => {
    const r = fromFlat([
      e('invoiceNumber', 0, 'INV-1', [3]),
      e('poNumber', 0, '', [], 1),
      e('line.description', 1, 'Bolt', [7, 8]),
      e('line.quantity', 2, '5 PCS', [12]),
      e('hsn.cgst', 1, '9.00', [20]),
    ]);
    expect(r.issues).toEqual([]);
    expect(r.ext.invoiceNumber).toEqual({ value: 'INV-1', spanIds: [3], confidence: 0.9 });
    expect(r.ext.poNumber).toEqual({ value: null, spanIds: [], confidence: 1 });
    expect(r.ext.supplierName).toEqual({ value: null, spanIds: [], confidence: 1 });
    expect(r.ext.lines).toHaveLength(2);
    expect(r.ext.lines[0]?.description).toEqual({
      value: 'Bolt',
      spanIds: [7, 8],
      confidence: 0.9,
    });
    expect(r.ext.lines[0]?.quantity.value).toBeNull(); // a field the model left out of a row is absent
    expect(r.ext.lines[1]?.description.value).toBeNull(); // row 2 only has a quantity
    expect(r.ext.lines[1]?.quantity.value).toBe('5 PCS');
    expect(r.ext.hsnRows).toHaveLength(1);
    expect(r.ext.hsnRows[0]?.cgst.value).toBe('9.00');
  });

  it('keeps the model order out of it: rows are placed by line number, gaps are all-absent rows', () => {
    const r = fromFlat([e('line.sku', 3, 'X')]);
    expect(r.ext.lines).toHaveLength(3);
    expect(r.ext.lines[2]?.sku.value).toBe('X');
    expect(r.ext.lines[0]?.sku.value).toBeNull();
  });

  it('drops both copies of a duplicate entry and sends that field to repair', () => {
    const r = fromFlat([e('invoiceDate', 0, '01/01/2026'), e('invoiceDate', 0, '02/01/2026')]);
    expect(r.ext.invoiceDate.value).toBeNull();
    expect(r.issues).toEqual([
      { kind: 'DUPLICATE', ref: 'header.invoiceDate', detail: expect.any(String) },
    ]);
  });

  it('flags a duplicate line field with its own ref', () => {
    const r = fromFlat([e('line.uom', 2, 'PCS'), e('line.uom', 2, 'KG')]);
    expect(r.issues.map((i) => i.ref)).toEqual(['line.2.uom']);
  });

  it('ignores an unknown field name or a wrong line number, with no ref (nothing to repair)', () => {
    const r = fromFlat([
      e('invoiceNo', 0, 'x'),
      e('invoiceNumber', 2, 'x'), // header fields use l 0
      e('line.sku', 0, 'x'), // line fields need l >= 1
      e('line.sku', 51, 'x'),
      e('hsn.cgst', 21, 'x'),
      e('line.sku', 1.5, 'x'),
    ]);
    expect(r.issues.map((i) => i.kind)).toEqual([
      'UNKNOWN_FIELD',
      'BAD_LINE_NO',
      'BAD_LINE_NO',
      'BAD_LINE_NO',
      'BAD_LINE_NO',
      'BAD_LINE_NO',
    ]);
    expect(r.issues.every((i) => i.ref === undefined)).toBe(true);
    expect(r.ext.lines).toEqual([]);
  });

  it('sends an entry with a bad confidence or more than 6 spans to repair, and leaves the field absent', () => {
    const r = fromFlat([
      e('grandTotal', 0, '10', [1], 1.5),
      e('taxableTotal', 0, '9', [1, 2, 3, 4, 5, 6, 7]),
      e('ifsc', 0, 'X', [1.5]),
      e('bankAccount', 0, 'X', [1], Number.NaN),
    ]);
    expect(r.issues.map((i) => [i.kind, i.ref])).toEqual([
      ['BAD_ENTRY', 'header.grandTotal'],
      ['BAD_ENTRY', 'header.taxableTotal'],
      ['BAD_ENTRY', 'header.ifsc'],
      ['BAD_ENTRY', 'header.bankAccount'],
    ]);
    expect(r.ext.grandTotal.value).toBeNull();
  });

  it('accepts exactly 6 spans, confidence 0 and 1, and exactly 50 lines and 20 HSN rows', () => {
    const r = fromFlat([
      e('grandTotal', 0, '10', [1, 2, 3, 4, 5, 6], 0),
      e('taxableTotal', 0, '9', [1], 1),
      e('line.sku', 50, 'x'),
      e('hsn.hsn', 20, '1234'),
    ]);
    expect(r.issues).toEqual([]);
    expect(r.ext.lines).toHaveLength(50);
    expect(r.ext.hsnRows).toHaveLength(20);
  });

  it('treats an empty value as absent even with spans cited (they are dropped with it)', () => {
    const r = fromFlat([e('ifsc', 0, '', [4, 5], 0.2)]);
    expect(r.ext.ifsc).toEqual({ value: null, spanIds: [], confidence: 1 });
  });
});

describe('repairFromFlat', () => {
  it('turns entries into ref-keyed corrections', () => {
    const r = repairFromFlat([e('header.invoiceNumber' as never, 0, 'x')]);
    // `header.` is not part of the wire name: header fields are bare
    expect(r.items).toEqual([]);
    expect(r.issues).toHaveLength(1);
    const ok = repairFromFlat([
      e('invoiceNumber', 0, 'INV-1', [2], 0.8),
      e('line.quantity', 3, '', [], 1),
    ]);
    expect(ok.issues).toEqual([]);
    expect(ok.items).toEqual([
      { ref: 'header.invoiceNumber', value: 'INV-1', spanIds: [2], confidence: 0.8 },
      { ref: 'line.3.quantity', value: null, spanIds: [], confidence: 1 },
    ]);
  });

  it('drops duplicates', () => {
    const r = repairFromFlat([e('ifsc', 0, 'A'), e('ifsc', 0, 'B')]);
    expect(r.items).toEqual([]);
    expect(r.issues[0]?.kind).toBe('DUPLICATE');
  });
});

describe('flatRef', () => {
  it('names a field the way GroundedField.key does', () => {
    expect(flatRef('invoiceNumber', 0)).toBe('header.invoiceNumber');
    expect(flatRef('line.sku', 4)).toBe('line.4.sku');
    expect(flatRef('hsn.cgst', 2)).toBe('hsn.2.cgst');
    expect(flatRef('nope', 0)).toBeNull();
    expect(flatRef('line.sku', 0)).toBeNull();
  });
});

describe('flatName', () => {
  it('is the inverse of flatRef', () => {
    expect(flatName('header.grandTotal')).toEqual({ f: 'grandTotal', l: 0 });
    expect(flatName('line.4.sku')).toEqual({ f: 'line.sku', l: 4 });
    expect(flatName('hsn.2.cgst')).toEqual({ f: 'hsn.cgst', l: 2 });
    for (const bad of [
      'header.nope',
      'line.0.sku',
      'line.51.sku',
      'hsn.21.hsn',
      'line.1.nope',
      'x',
      'header.sku',
    ]) {
      expect(flatName(bad), bad).toBeNull();
    }
    for (const ref of ['header.invoiceNumber', 'line.50.lineTaxable', 'hsn.20.igst']) {
      const n = flatName(ref);
      expect(n && flatRef(n.f, n.l)).toBe(ref);
    }
  });
});
