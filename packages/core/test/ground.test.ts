import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FIELD_KINDS,
  type FieldKind,
  type GroundInput,
  ground,
  levenshteinRatioInText,
} from '../src/ground';
import { buildSpans, type ParsedDocument, type RawPage } from '../src/spans';

const H = 600;
const it1 = (str: string, x: number, top: number, w = str.length * 5) => ({
  str,
  transform: [10, 0, 0, 10, x, H - top],
  width: w,
  height: 10,
});
/** Each string becomes one span on its own line (ids 1..n), 20 points apart. */
const docOf = (...lines: string[]): ParsedDocument => {
  const page: RawPage = {
    width: 800,
    height: H,
    items: lines.map((t, i) => it1(t, 40, 50 + i * 20)),
  };
  return buildSpans('doc_1', [page]);
};
const run = (kind: FieldKind, value: string | null, spanIds: number[], doc: ParsedDocument) =>
  ground({ kind, value, spanIds, doc } satisfies GroundInput);

describe('ground: null values', () => {
  it('passes a null value with no spans and fails one that still cites spans', () => {
    const doc = docOf('PO Number:');
    expect(run('text', null, [], doc)).toEqual({ ok: true, citation: [] });
    expect(run('text', null, [1], doc)).toEqual({ ok: false, reason: 'NULL_WITH_SPANS' });
  });

  it('fails a real value that cites nothing', () => {
    expect(run('text', 'INV81', [], docOf('Invoice No.: INV81'))).toEqual({
      ok: false,
      reason: 'VALUE_NOT_IN_SPANS',
    });
  });
});

describe('ground: span ids', () => {
  it('fails with UNKNOWN_SPAN when any cited id does not exist, even if another cited span matches', () => {
    const doc = docOf('Invoice No.: INV81');
    expect(run('text', 'INV81', [1, 2], doc)).toEqual({ ok: false, reason: 'UNKNOWN_SPAN' });
    expect(run('text', 'INV81', [0], doc)).toEqual({ ok: false, reason: 'UNKNOWN_SPAN' });
    expect(run('text', 'INV81', [-1], doc)).toEqual({ ok: false, reason: 'UNKNOWN_SPAN' });
  });
});

describe('ground: amounts, quantities, dates and rates compare parsed values, not strings', () => {
  const rows: Array<[FieldKind, string, string, boolean]> = [
    // kind, model value, span text, grounds?
    ['amount', '6,57,500.00', '₹ 6,57,500.00', true],
    ['amount', '657500', 'Rs.6,57,500/-', true],
    ['amount', '₹ 6,57,500.00', '657500.00', true],
    ['amount', '6,57,500.00', 'INR 6,57,500.00', true],
    ['amount', '6,57,500.00', '6,57,000.00', false],
    ['amount', '6,57,500.001', '6,57,500.00', false], // more than 2 decimals is not a valid value
    ['amount', 'abc', '6,57,500.00', false],
    // the number must be the whole span: a number inside other text does not ground it
    ['amount', '6,57,500.00', 'Total ₹ 6,57,500.00', false],
    ['amount', '6,57,500.00', 'Qty 10 Total 65,750.00 other 6,57,500.00', false],
    ['quantity', '10', '10.000 PCS', true],
    ['quantity', '10', '10', true],
    ['quantity', '2.5 kg', '2.500 KG', true],
    ['quantity', '10', '100', false],
    ['quantity', '10.000', '10', true],
    ['quantity', '10', 'Qty 10.000 PCS', false],
    // c_0072 line 4: the model said 3, the true quantity was 1; the 3 sits in the description
    ['quantity', '3', 'conduit pipe 25mm 3 metre', false],
    ['amount', '9,44,792.00', 'Taxable Value: Rs.9,44,792.00', true],
    ['amount', '944792.00', 'Taxable Value: Rs.9,44,792.00', true],
    ['amount', '3', 'Qty 3 at Rs 5 per box: 3', false],
    ['quantity', '3', 'Item 3: 12 pcs', false],
    ['quantity', '12', 'Item 3: 12 pcs', false],
    ['quantity', '12', 'Qty: 12 pcs', true],
    ['quantity', '12', 'Qty: 12 pcs extra words', false],
    ['quantity', '25', 'conduit pipe 25mm 3 metre', false],
    ['quantity', '1', '1 metre', true],
    ['date', '2026-11-03', 'Date: 03/11/2026', true],
    ['date', '03-Nov-26', 'Invoice Date 3rd Nov 2026', true],
    ['date', '03/11/2026', 'Invoice Date 2026-11-03', true],
    ['date', '2026-11-03', 'Date: 11/03/2026', false], // slashes are DD/MM, so this is 11 March
    ['date', '2026-11-03', 'Date: 04/11/2026', false],
    ['date', '31/02/2026', 'Date: 31/02/2026', false], // an impossible date never grounds
    ['rate', '18%', '18.00 %', true],
    ['rate', '18', '@18', true],
    ['rate', '18%', 'Rate 18.00 %', false],
    ['rate', '18', 'IGST @18', false],
    ['rate', '18%', 'Rate 12%', false],
    ['rate', '18', '18', true], // a span that is only the number
    ['rate', '18', '18 PCS', false], // a bare number inside other text is not a rate
    ['rate', '1800', '18%', false],
  ];
  it.each(rows)('%s %j against %j: %s', (kind, value, text, expected) => {
    const doc = docOf(text);
    expect(run(kind, value, [1], doc).ok).toBe(expected);
    if (!expected)
      expect(run(kind, value, [1], doc)).toEqual({ ok: false, reason: 'VALUE_NOT_IN_SPANS' });
  });

  it('reads the cited spans together, in reading order', () => {
    const doc = docOf('Total', '₹ 6,57,500.00', '1.00');
    expect(run('amount', '657500', [1, 2], doc).ok).toBe(true); // a label span may be cited with it
    expect(run('amount', '1', [1, 2], doc).ok).toBe(false); // span 3 is not cited
    expect(run('amount', '1', [3], doc).ok).toBe(true);
    // the number has to be a span of its own, not the join of the cited spans
    expect(run('amount', '657500', [1], doc).ok).toBe(false);
  });
});

describe('ground: text fields', () => {
  it('passes on case-insensitive containment with whitespace collapsed', () => {
    const doc = docOf('Supplier:   Dash   Associates Ltd');
    expect(run('text', 'dash associates ltd', [1], doc).ok).toBe(true);
    expect(run('text', 'DASH ASSOCIATES', [1], doc).ok).toBe(true);
  });

  it('passes when the value and the text differ only in spaces (a GSTIN printed in groups)', () => {
    expect(run('text', '29AABCN4821K1ZA', [1], docOf('GSTIN: 29 AABCN 4821K 1ZA')).ok).toBe(true);
    expect(run('text', '29 AABCN 4821K 1ZA', [1], docOf('GSTIN: 29AABCN4821K1ZA')).ok).toBe(true);
  });

  it('passes a near match at a Levenshtein ratio of 0.92 or more and fails below it', () => {
    // 25 characters: 2 edits is 0.92, 3 edits is 0.88
    const printed = 'Supplier: Meridian Works Pvt Limited';
    expect(run('text', 'Meridian Works Pvt Limitid', [1], docOf(printed)).ok).toBe(true); // 1 edit in 26
    expect(run('text', 'Meridian Works Pvt Limeted', [1], docOf(printed)).ok).toBe(true);
    expect(run('text', 'Meridian Wurks Pvt Limitid', [1], docOf(printed)).ok).toBe(true); // 2 edits in 26 = 0.923
    expect(run('text', 'Meridian Wurks Pvt Lumitod', [1], docOf(printed))).toEqual({
      ok: false,
      reason: 'VALUE_NOT_IN_SPANS',
    }); // 3 edits in 26 = 0.885
  });

  it('passes at exactly 0.92 (2 edits in 25 characters)', () => {
    const printed = 'abcdefghijklmnopqrstuvwxy';
    expect(run('text', 'abXdefghijklmnopqrstuvwYy', [1], docOf(printed)).ok).toBe(true);
  });

  it('counts an extra character in the printed text as one edit (insertion)', () => {
    // 13 characters, 1 edit: 0.923
    expect(run('text', 'abcdefghijklm', [1], docOf('abcdefXghijklm')).ok).toBe(true);
    expect(run('text', 'abcdefghijkl', [1], docOf('abcdefXghijkl')).ok).toBe(false); // 12 chars: 0.917
  });

  it('fails a value that is not there at all', () => {
    expect(run('text', 'INV99', [1], docOf('Invoice No.: INV81'))).toEqual({
      ok: false,
      reason: 'VALUE_NOT_IN_SPANS',
    });
  });

  it('does not pass a value that is only in a span that was not cited', () => {
    const doc = docOf('Invoice No.: INV81', 'Other: INV99');
    expect(run('text', 'INV99', [1], doc).ok).toBe(false);
    expect(run('text', 'INV99', [2], doc).ok).toBe(true);
  });

  it('an empty or blank string value never grounds', () => {
    expect(run('text', '', [1], docOf('anything')).ok).toBe(false);
    expect(run('text', '   ', [1], docOf('anything')).ok).toBe(false);
  });
});

describe('ground: the citation', () => {
  it('is the union of the cited boxes per page', () => {
    const p1: RawPage = {
      width: 800,
      height: H,
      items: [it1('Total', 40, 100, 25), it1('₹ 10.00', 200, 100, 35), it1('Other', 40, 300, 25)],
    };
    const p2: RawPage = { width: 800, height: H, items: [it1('Total 10.00', 60, 80, 55)] };
    const doc = buildSpans('d', [p1, p2]);
    // spans: 1 Total(p1) 2 ₹ 10.00(p1) 3 Other(p1) 4 Total 10.00(p2)
    const r = run('amount', '10.00', [1, 2, 4], doc);
    expect(r).toEqual({
      ok: true,
      citation: [
        { page: 1, x: 40, y: 90, w: 195, h: 10 },
        { page: 2, x: 60, y: 70, w: 55, h: 10 },
      ],
    });
  });
});

describe('FIELD_KINDS', () => {
  it('classifies every header and line field of the extraction schema', () => {
    expect(FIELD_KINDS).toMatchObject({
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
    });
  });
});

describe('levenshteinRatioInText', () => {
  it('is 1 for a contained value, and scores the best matching window otherwise', () => {
    expect(levenshteinRatioInText('abc', 'xxabcxx')).toBe(1);
    expect(levenshteinRatioInText('abcd', 'xxabxdxx')).toBeCloseTo(0.75, 5);
    expect(levenshteinRatioInText('abc', '')).toBe(0);
    expect(levenshteinRatioInText('', 'abc')).toBe(0);
  });

  it('never exceeds 1 or goes below 0, and a contained value always scores 1', async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 12 }),
        fc.string({ maxLength: 12 }),
        fc.string({ maxLength: 12 }),
        (a, mid, b) => {
          const r = levenshteinRatioInText(mid, `${a}${mid}${b}`);
          expect(r).toBeGreaterThanOrEqual(0);
          expect(r).toBeLessThanOrEqual(1);
          if (mid.length > 0) expect(r).toBe(1);
        },
      ),
    );
  });
});

describe('ground: properties', () => {
  it('a printed amount always grounds, whatever grouping style it is printed in', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99_999_999_99 }),
        fc.constantFrom('indian', 'plain', 'rs', 'inr'),
        (paise, style) => {
          const rupees = Math.floor(paise / 100);
          const frac = String(paise % 100).padStart(2, '0');
          const digits = String(rupees);
          const indian =
            digits.length <= 3
              ? digits
              : `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
          const printed = {
            indian: `₹ ${indian}.${frac}`,
            plain: `${rupees}.${frac}`,
            rs: `Rs.${indian}`,
            inr: `INR ${indian}.${frac}/-`,
          }[style];
          const model = `${indian}.${frac}`;
          const res = run('amount', model, [1], docOf(printed));
          expect(res.ok, `${printed} vs ${model}`).toBe(style === 'rs' ? frac === '00' : true);
        },
      ),
    );
  });
});
