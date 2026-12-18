import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyRepair,
  type CitedIn,
  CRITICAL_CONFIDENCE,
  type ExtractionIn,
  failedFields,
  finishExtraction,
  formatSpanLines,
  groundExtraction,
  isCritical,
  unverifiedFields,
} from '../src/extraction';
import { buildSpans, type ParsedDocument, type RawPage } from '../src/spans';

const H = 600;
const item = (str: string, x: number, top: number, w = str.length * 5) => ({
  str,
  transform: [10, 0, 0, 10, x, H - top],
  width: w,
  height: 10,
});
/** One cell per entry, columns 200 points apart; row r sits at top 50 + 20 r. */
const grid = (rows: string[][]): ParsedDocument => {
  const page: RawPage = {
    width: 800,
    height: H,
    items: rows.flatMap((cells, r) => cells.map((c, i) => item(c, 20 + i * 200, 50 + r * 20))),
  };
  return buildSpans('doc_1', [page]);
};
const nul: CitedIn = { value: null, spanIds: [], confidence: 1 };
const c = (value: string, spanIds: number[], confidence = 0.99): CitedIn => ({
  value,
  spanIds,
  confidence,
});
const blank = (): ExtractionIn => ({
  invoiceNumber: nul,
  invoiceDate: nul,
  poNumber: nul,
  supplierName: nul,
  supplierGstin: nul,
  buyerGstin: nul,
  placeOfSupply: nul,
  bankAccount: nul,
  ifsc: nul,
  taxableTotal: nul,
  cgstTotal: nul,
  sgstTotal: nul,
  igstTotal: nul,
  grandTotal: nul,
  lines: [],
  hsnRows: [],
});
const row = (
  o: Partial<Record<'hsn' | 'taxable' | 'rate' | 'cgst' | 'sgst' | 'igst', CitedIn>>,
) => ({
  hsn: nul,
  taxable: nul,
  rate: nul,
  cgst: nul,
  sgst: nul,
  igst: nul,
  ...o,
});
const get = (fields: ReturnType<typeof groundExtraction>, key: string) => {
  const f = fields.find((x) => x.key === key);
  if (!f) throw new Error(`no field ${key}`);
  return f;
};

describe('groundExtraction: normalised values', () => {
  const doc = grid([
    ['Invoice No.: INV/0042', 'Date: 03/11/2026'],
    ['GSTIN: 29 AABCN 4821K 1ZA', 'Place of Supply: 27-Maharashtra'],
    ['IFSC icic0cgk4yx', 'A/c 1451-9605-482'],
    ['Total ₹ 6,57,500.00', 'Qty 2.500 kg', 'Rate 18 %', 'Unit 1,200.50'],
  ]);
  // spans: 1 Invoice No.; 2 Date; 3 GSTIN; 4 Place; 5 IFSC; 6 A/c; 7 Total; 8 Qty; 9 Rate; 10 Unit
  const ext: ExtractionIn = {
    ...blank(),
    invoiceNumber: c('INV/0042', [1]),
    invoiceDate: c('03/11/2026', [2]),
    supplierGstin: c('29 AABCN 4821K 1ZA', [3]),
    placeOfSupply: c('Maharashtra', [4]),
    ifsc: c('icic0cgk4yx', [5]),
    bankAccount: c('1451-9605-482', [6]),
    grandTotal: c('₹ 6,57,500.00', [7]),
    lines: [
      {
        description: nul,
        sku: nul,
        hsn: nul,
        quantity: c('2.5 kg', [8]),
        uom: c('kg', [8]),
        unitPrice: c('1,200.50', [10]),
        gstRate: c('18 %', [9]),
        lineTaxable: nul,
      },
    ],
  };
  const fields = groundExtraction(ext, doc);

  it('stores the canonical value next to the raw one', () => {
    expect(get(fields, 'header.invoiceNumber')).toMatchObject({
      raw: 'INV/0042',
      norm: 'INV42',
      grounded: true,
    });
    expect(get(fields, 'header.invoiceDate').norm).toBe('2026-11-03');
    expect(get(fields, 'header.supplierGstin').norm).toBe('29AABCN4821K1ZA');
    expect(get(fields, 'header.placeOfSupply').norm).toBe('27');
    expect(get(fields, 'header.ifsc').norm).toBe('ICIC0CGK4YX');
    expect(get(fields, 'header.bankAccount').norm).toBe('14519605482');
    expect(get(fields, 'header.grandTotal').norm).toBe(65750000);
    expect(get(fields, 'line.1.quantity').norm).toBe(2500);
    expect(get(fields, 'line.1.uom').norm).toBe('KG');
    expect(get(fields, 'line.1.unitPrice').norm).toBe(120050);
    expect(get(fields, 'line.1.gstRate').norm).toBe(1800);
  });

  it('keeps a null value null and grounded when it cites nothing', () => {
    expect(get(fields, 'header.poNumber')).toMatchObject({
      raw: null,
      norm: null,
      grounded: true,
      citation: [],
    });
  });

  it('numbers lines and rows from 1 and keys fields by scope, index and name', () => {
    const keys = fields.map((f) => f.key);
    expect(keys).toContain('header.invoiceNumber');
    expect(keys).toContain('line.1.description');
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('marks the PRD critical fields', () => {
    for (const k of [
      'header.invoiceNumber',
      'header.invoiceDate',
      'header.supplierGstin',
      'header.taxableTotal',
      'header.cgstTotal',
      'header.sgstTotal',
      'header.igstTotal',
      'header.grandTotal',
      'line.1.quantity',
      'line.1.unitPrice',
    ]) {
      expect(get(fields, k).critical, k).toBe(true);
    }
    for (const k of [
      'header.poNumber',
      'header.supplierName',
      'header.ifsc',
      'line.1.description',
      'line.1.uom',
      'line.1.gstRate',
      'line.1.lineTaxable',
    ]) {
      expect(get(fields, k).critical, k).toBe(false);
    }
    expect(isCritical('hsn', 'cgst')).toBe(false);
  });

  it('reports why a field failed', () => {
    const bad = groundExtraction(
      {
        ...ext,
        invoiceNumber: c('INV99', [1]),
        invoiceDate: c('03/11/2026', [99]),
        poNumber: c('PO1', []),
      },
      doc,
    );
    expect(get(bad, 'header.invoiceNumber')).toMatchObject({
      grounded: false,
      reason: 'VALUE_NOT_IN_SPANS',
    });
    expect(get(bad, 'header.invoiceDate')).toMatchObject({
      grounded: false,
      reason: 'UNKNOWN_SPAN',
    });
    expect(get(bad, 'header.poNumber')).toMatchObject({
      grounded: false,
      reason: 'VALUE_NOT_IN_SPANS',
    });
    expect(failedFields(bad).map((f) => f.key)).toEqual([
      'header.invoiceNumber',
      'header.invoiceDate',
      'header.poNumber',
    ]);
  });
});

describe('finishExtraction: derived tax totals from HSN rows', () => {
  // row 0 header, rows 1-2 are HSN rows: hsn, taxable, rate, cgst, sgst, igst
  const doc = grid([
    ['Total 1,000.00'],
    ['2201', '249', '18%', '22.41', '22.41', '0'],
    ['8471', '77837', '18%', '7005.33', '7005.33', '0'],
  ]);
  // spans: 1 Total; row1: 2..7; row2: 8..13
  const rows = [
    row({
      hsn: c('2201', [2]),
      taxable: c('249', [3]),
      rate: c('18%', [4]),
      cgst: c('22.41', [5]),
      sgst: c('22.41', [6]),
      igst: c('0', [7]),
    }),
    row({
      hsn: c('8471', [8]),
      taxable: c('77837', [9]),
      rate: c('18%', [10]),
      cgst: c('7005.33', [11]),
      sgst: c('7005.33', [12]),
      igst: c('0', [13]),
    }),
  ];
  const ext = { ...blank(), grandTotal: c('1,000.00', [1]), hsnRows: rows };

  it('sums a column into the total only when the printed total is absent, with derived and a union citation', () => {
    const f = finishExtraction(groundExtraction(ext, doc), doc);
    expect(get(f, 'header.cgstTotal')).toMatchObject({
      norm: 702774,
      derived: true,
      grounded: true,
      raw: null,
    });
    expect(get(f, 'header.cgstTotal').spanIds).toEqual([5, 11]);
    expect(get(f, 'header.cgstTotal').citation).toEqual([{ page: 1, x: 620, y: 60, w: 35, h: 30 }]);
    expect(get(f, 'header.sgstTotal')).toMatchObject({
      norm: 702774,
      derived: true,
      grounded: true,
    });
    expect(get(f, 'header.igstTotal')).toMatchObject({ norm: 0, derived: true, grounded: true });
    expect(get(f, 'header.grandTotal').derived).toBe(false);
  });

  it('never replaces a printed total', () => {
    const f = finishExtraction(
      groundExtraction({ ...ext, cgstTotal: c('7,027.74', [1]) }, doc),
      doc,
    );
    // the cited span does not contain it, so it fails grounding, but it is not replaced by a derived value
    expect(get(f, 'header.cgstTotal')).toMatchObject({ derived: false, raw: '7,027.74' });
  });

  it('is grounded only if every summed row is grounded', () => {
    const broken = {
      ...ext,
      hsnRows: [
        rows[0] as (typeof rows)[0],
        { ...(rows[1] as (typeof rows)[0]), cgst: c('9999.99', [11]) },
      ],
    };
    const f = finishExtraction(groundExtraction(broken, doc), doc);
    expect(get(f, 'header.cgstTotal')).toMatchObject({ derived: true, grounded: false });
    expect(get(f, 'header.sgstTotal')).toMatchObject({ derived: true, grounded: true });
    expect(unverifiedFields(f).map((x) => x.key)).toEqual(['header.cgstTotal']);
  });

  it('takes the lowest row confidence, so one unsure row makes a critical total unverified', () => {
    const unsure = {
      ...ext,
      hsnRows: [
        rows[0] as (typeof rows)[0],
        { ...(rows[1] as (typeof rows)[0]), cgst: c('7005.33', [11], 0.7) },
      ],
    };
    const f = finishExtraction(groundExtraction(unsure, doc), doc);
    expect(get(f, 'header.cgstTotal')).toMatchObject({
      derived: true,
      confidence: 0.7,
      grounded: false,
      reason: 'LOW_CONFIDENCE',
    });
  });

  it('does not derive without rows, and a row with a missing cell makes the total ungrounded', () => {
    const none = finishExtraction(groundExtraction({ ...ext, hsnRows: [] }, doc), doc);
    expect(get(none, 'header.cgstTotal')).toMatchObject({
      norm: null,
      derived: false,
      grounded: true,
    });
    const gap = finishExtraction(
      groundExtraction({ ...ext, hsnRows: [row({ cgst: nul, sgst: nul, igst: nul })] }, doc),
      doc,
    );
    expect(get(gap, 'header.cgstTotal')).toMatchObject({ derived: true, grounded: false });
  });
});

describe('finishExtraction: policy after repair', () => {
  const doc = grid([['Invoice No.: INV81', 'Supplier: Dash Associates Ltd', 'Total 100.00']]);
  const base = {
    ...blank(),
    invoiceNumber: c('INV81', [1]),
    supplierName: c('Dash Associates Ltd', [2]),
    grandTotal: c('100.00', [3]),
  };

  it('flags a critical field with confidence under 0.80 even though it grounds', () => {
    const f = finishExtraction(
      groundExtraction({ ...base, invoiceNumber: c('INV81', [1], 0.79) }, doc),
      doc,
    );
    expect(get(f, 'header.invoiceNumber')).toMatchObject({
      grounded: false,
      reason: 'LOW_CONFIDENCE',
      raw: 'INV81',
    });
    expect(unverifiedFields(f).map((x) => x.key)).toEqual(['header.invoiceNumber']);
    const ok = finishExtraction(
      groundExtraction({ ...base, invoiceNumber: c('INV81', [1], CRITICAL_CONFIDENCE) }, doc),
      doc,
    );
    expect(get(ok, 'header.invoiceNumber').grounded).toBe(true);
  });

  it('does not flag low confidence on a non-critical field', () => {
    const f = finishExtraction(
      groundExtraction({ ...base, supplierName: c('Dash Associates Ltd', [2], 0.1) }, doc),
      doc,
    );
    expect(get(f, 'header.supplierName').grounded).toBe(true);
  });

  it('keeps a failed critical field (ungrounded) and nulls a failed non-critical one', () => {
    const f = finishExtraction(
      groundExtraction(
        { ...base, invoiceNumber: c('INV99', [1]), supplierName: c('Nobody Ltd', [2]) },
        doc,
      ),
      doc,
    );
    expect(get(f, 'header.invoiceNumber')).toMatchObject({ grounded: false, raw: 'INV99' });
    expect(get(f, 'header.supplierName')).toMatchObject({
      raw: null,
      norm: null,
      grounded: true,
      dropped: true,
      spanIds: [],
      citation: [],
    });
  });

  it('property: after finishing, an ungrounded non-null field is always critical', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            k: fc.constantFrom('invoiceNumber', 'supplierName', 'poNumber', 'grandTotal'),
            v: fc.constantFrom('INV81', 'Dash Associates Ltd', '100.00', 'zzz', null),
            ids: fc.constantFrom([1], [2], [3], [] as number[], [9]),
            conf: fc.constantFrom(0.1, 0.79, 0.8, 1),
          }),
          { maxLength: 6 },
        ),
        (edits) => {
          const e: ExtractionIn = { ...base };
          for (const x of edits)
            (e as unknown as Record<string, CitedIn>)[x.k] = {
              value: x.v,
              spanIds: x.ids,
              confidence: x.conf,
            };
          const f = finishExtraction(groundExtraction(e, doc), doc);
          for (const field of f) {
            if (!field.grounded) expect(field.critical, field.key).toBe(true);
            if (field.dropped) expect(field.raw).toBeNull();
          }
        },
      ),
    );
  });
});

describe('applyRepair', () => {
  it('replaces only the requested fields and ignores unknown refs', () => {
    const ext = {
      ...blank(),
      invoiceNumber: c('INV99', [1]),
      supplierName: c('Keep', [2]),
      lines: [
        {
          description: c('old', [1]),
          sku: nul,
          hsn: nul,
          quantity: nul,
          uom: nul,
          unitPrice: nul,
          gstRate: nul,
          lineTaxable: nul,
        },
      ],
      hsnRows: [row({ cgst: c('1', [3]) })],
    };
    const out = applyRepair(
      ext,
      ['header.invoiceNumber', 'line.1.description', 'hsn.1.cgst'],
      [
        { ref: 'header.invoiceNumber', value: 'INV81', spanIds: [1], confidence: 0.9 },
        { ref: 'header.supplierName', value: 'Hacked', spanIds: [2], confidence: 1 },
        { ref: 'line.1.description', value: 'new', spanIds: [2], confidence: 0.9 },
        { ref: 'hsn.1.cgst', value: '2', spanIds: [4], confidence: 0.9 },
        { ref: 'line.9.description', value: 'x', spanIds: [], confidence: 1 },
      ],
    );
    expect(out.invoiceNumber.value).toBe('INV81');
    expect(out.supplierName.value).toBe('Keep');
    expect(out.lines[0]?.description.value).toBe('new');
    expect(out.hsnRows[0]?.cgst).toEqual(c('2', [4], 0.9));
    expect(ext.invoiceNumber.value).toBe('INV99'); // the input is not mutated
  });
});

describe('formatSpanLines', () => {
  it('prints spans by visual line with their ids, per page', () => {
    const doc = grid([
      ['Invoice No.:', 'INV81'],
      ['GSTIN:', '29AABCN4821K1ZA'],
    ]);
    expect(formatSpanLines(doc)).toBe(
      '[page 1]\nL01  #1 Invoice No.:  |  #2 INV81\nL02  #3 GSTIN:  |  #4 29AABCN4821K1ZA',
    );
  });
  it('puts spans whose baselines differ by under 2 points on one line, and 2 or more on the next', () => {
    const page: RawPage = {
      width: 800,
      height: H,
      items: [item('a', 20, 100), item('b', 300, 101.9), item('c', 600, 104)],
    };
    expect(formatSpanLines(buildSpans('d', [page]))).toBe(
      '[page 1]\nL01  #1 a  |  #2 b\nL02  #3 c',
    );
  });
  it('can print only the lines near some spans', () => {
    const doc = grid([['a'], ['b'], ['c'], ['d'], ['e'], ['f']]);
    expect(formatSpanLines(doc, { aroundSpanIds: [3], radius: 1 })).toBe(
      '[page 1]\nL02  #2 b\nL03  #3 c\nL04  #4 d',
    );
    expect(formatSpanLines(doc, { aroundSpanIds: [], radius: 1 })).toContain('L06  #6 f'); // nothing cited: everything
  });
});
