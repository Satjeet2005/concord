import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  convertToPoUnits,
  type InvLine,
  MATCH_FLOOR_PPM,
  matchLines,
  type PoLine,
  pairScore,
} from '../../src/index';

const inv = (over: Partial<InvLine> = {}): InvLine => ({
  lineNo: 1,
  sku: 'GLV-NIT',
  hsn: '4015',
  description: 'Nitrile Gloves Box',
  uom: 'PCS',
  qtyMilli: 10_000,
  unitPricePaise: 10_000,
  ...over,
});

const po = (over: Partial<PoLine> = {}): PoLine => ({
  lineNo: 1,
  sku: 'GLV-NIT',
  hsn: '4015',
  description: 'Nitrile Gloves Box',
  uom: 'PCS',
  packSizeMilli: null,
  qtyMilli: 10_000,
  unitPricePaise: 10_000,
  openQtyMilli: 10_000,
  ...over,
});

/** A deterministic stand-in for embedding cosine: token overlap mapped into [0, 1]. */
const fakeCosine = (a: string, b: string): number => {
  const ta = new Set(a.toLowerCase().split(/\W+/).filter(Boolean));
  const tb = new Set(b.toLowerCase().split(/\W+/).filter(Boolean));
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const union = new Set([...ta, ...tb]).size;
  return union === 0 ? 0 : inter / union;
};

describe('convertToPoUnits', () => {
  const conv = (
    iu: string | null,
    qty: number,
    price: number,
    pu: string,
    pack: number | null = null,
  ) =>
    convertToPoUnits(
      { uom: iu, qtyMilli: qty, unitPricePaise: price },
      { uom: pu, packSizeMilli: pack },
    );

  it('leaves the same unit alone, ignoring case and spaces', () => {
    expect(conv('PCS', 5_000, 100, 'PCS')).toEqual({ qtyMilli: 5_000, unitPricePaise: 100 });
    expect(conv(' pcs ', 5_000, 100, 'PCS')).toEqual({ qtyMilli: 5_000, unitPricePaise: 100 });
  });
  it('treats PCS, NOS and EA as equal', () => {
    for (const a of ['PCS', 'NOS', 'EA']) {
      for (const b of ['PCS', 'NOS', 'EA']) {
        expect(conv(a, 3_000, 70, b)).toEqual({ qtyMilli: 3_000, unitPricePaise: 70 });
      }
    }
  });
  it('treats an unprinted invoice unit as the PO unit', () => {
    expect(conv(null, 3_000, 70, 'BOX', 12_000)).toEqual({ qtyMilli: 3_000, unitPricePaise: 70 });
  });
  it('pieces to boxes divides the quantity and multiplies the price by the pack size', () => {
    // 24 pieces at 100.00 each = 2 boxes of 12 at 1200.00 each
    expect(conv('PCS', 24_000, 10_000, 'BOX', 12_000)).toEqual({
      qtyMilli: 2_000,
      unitPricePaise: 120_000,
    });
    expect(conv('NOS', 24_000, 10_000, 'PKT', 12_000)).toEqual({
      qtyMilli: 2_000,
      unitPricePaise: 120_000,
    });
  });
  it('boxes to pieces does the reverse', () => {
    expect(conv('BOX', 2_000, 120_000, 'PCS', 12_000)).toEqual({
      qtyMilli: 24_000,
      unitPricePaise: 10_000,
    });
  });
  it('scales KG to G and L to ML by 1000, and back', () => {
    expect(conv('KG', 2_500, 100_000, 'G')).toEqual({ qtyMilli: 2_500_000, unitPricePaise: 100 });
    expect(conv('G', 2_500_000, 100, 'KG')).toEqual({ qtyMilli: 2_500, unitPricePaise: 100_000 });
    expect(conv('L', 1_000, 5_000, 'ML')).toEqual({ qtyMilli: 1_000_000, unitPricePaise: 5 });
    expect(conv('ML', 1_000_000, 5, 'L')).toEqual({ qtyMilli: 1_000, unitPricePaise: 5_000 });
  });
  it('cannot convert across families, between BOX and PKT, or without a pack size', () => {
    expect(conv('PCS', 1_000, 100, 'KG')).toBeNull();
    expect(conv('BOX', 1_000, 100, 'PKT', 12_000)).toBeNull();
    expect(conv('PCS', 1_000, 100, 'BOX')).toBeNull();
    expect(conv('PCS', 1_000, 100, 'BOX', 0)).toBeNull();
    expect(conv('BOX', 1_000, 100, 'PCS', null)).toBeNull();
    expect(conv('FOO', 1_000, 100, 'BAR')).toBeNull();
  });
  it('round-trips pieces to boxes and back for whole-piece pack sizes', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 500 }), // pieces per box
        fc.integer({ min: 0, max: 2_000 }), // whole boxes
        fc.integer({ min: 1, max: 5_000_000 }), // price per piece, paise
        (perBox, boxes, price) => {
          const pack = perBox * 1000;
          const pieces = { uom: 'PCS', qtyMilli: boxes * pack, unitPricePaise: price };
          const asBoxes = convertToPoUnits(pieces, { uom: 'BOX', packSizeMilli: pack });
          expect(asBoxes?.qtyMilli).toBe(boxes * 1000);
          const back = convertToPoUnits(
            {
              uom: 'BOX',
              qtyMilli: asBoxes?.qtyMilli ?? 0,
              unitPricePaise: asBoxes?.unitPricePaise ?? 0,
            },
            { uom: 'PCS', packSizeMilli: pack },
          );
          expect(back).toEqual({ qtyMilli: pieces.qtyMilli, unitPricePaise: price });
        },
      ),
    );
  });
});

describe('pairScore parts', () => {
  const parts = (
    i: Partial<InvLine>,
    p: Partial<PoLine> = {},
    cosine?: (a: string, b: string) => number,
  ) => pairScore(inv(i), po(p), cosine).parts;

  it('s_code: equal SKUs after normalising case, spaces and hyphens score 1', () => {
    expect(parts({ sku: 'glv nit' }).code).toBe(10_000);
    expect(parts({ sku: 'GLV-NIT' }).code).toBe(10_000);
  });
  it('s_code: a missing invoice SKU falls back to 0.6 when the first 4 HSN digits match', () => {
    expect(parts({ sku: null, hsn: '401590' }).code).toBe(6_000);
    expect(parts({ sku: '', hsn: '4015' }).code).toBe(6_000);
  });
  it('s_code: a missing SKU with a different HSN, or two different SKUs, score 0', () => {
    expect(parts({ sku: null, hsn: '4016' }).code).toBe(0);
    expect(parts({ sku: 'OTHER', hsn: '4015' }).code).toBe(0); // present but wrong: no HSN rescue
    expect(parts({ sku: null, hsn: null }).code).toBe(0);
  });
  it('s_desc: identical text scores 1, disjoint text 0, partial overlap is the Jaccard ratio', () => {
    expect(parts({ description: 'nitrile gloves box' }).desc).toBe(10_000);
    expect(parts({ description: 'steel bolts' }).desc).toBe(0);
    expect(parts({ description: 'a b c' }, { description: 'a b d' }).desc).toBe(5_000);
  });
  it('s_desc: takes the larger of Jaccard and the rescaled injected cosine', () => {
    const p = { description: 'completely different words' };
    expect(parts(p, {}, () => 0.9).desc).toBe(8_000); // (0.9 - 0.5) / 0.5
    expect(parts(p, {}, () => 0.4).desc).toBe(0); // below 0.5 rescales to 0
    expect(parts({ description: 'a b c' }, { description: 'a b d' }, () => 0.6).desc).toBe(5_000); // Jaccard wins over 0.2
  });
  it('s_price: 1 when equal, 0.5 at 10% apart, 0 at 20% apart or more, either direction', () => {
    expect(parts({ unitPricePaise: 10_000 }).price).toBe(10_000);
    expect(parts({ unitPricePaise: 11_000 }).price).toBe(5_000);
    expect(parts({ unitPricePaise: 9_000 }).price).toBe(5_000);
    expect(parts({ unitPricePaise: 12_000 }).price).toBe(0);
    expect(parts({ unitPricePaise: 30_000 }).price).toBe(0);
  });
  it('s_price: a free PO line only matches a free invoice line', () => {
    expect(parts({ unitPricePaise: 0 }, { unitPricePaise: 0 }).price).toBe(10_000);
    expect(parts({ unitPricePaise: 100 }, { unitPricePaise: 0 }).price).toBe(0);
  });
  it('s_qty: 1 within the open quantity, else 1 - excess / ordered, floored at 0', () => {
    expect(parts({ qtyMilli: 10_000 }, { openQtyMilli: 10_000 }).qty).toBe(10_000);
    expect(parts({ qtyMilli: 15_000 }, { openQtyMilli: 10_000 }).qty).toBe(5_000);
    expect(parts({ qtyMilli: 30_000 }, { openQtyMilli: 10_000 }).qty).toBe(0);
    expect(parts({ qtyMilli: 6_000 }, { openQtyMilli: 4_000, qtyMilli: 10_000 }).qty).toBe(8_000);
  });
  it('weights are 0.35 code, 0.30 desc, 0.20 price, 0.15 qty, in exact integer parts per million', () => {
    expect(pairScore(inv(), po()).scorePpm).toBe(1_000_000);
    const s = pairScore(inv({ sku: 'X', description: 'zzz', unitPricePaise: 12_000 }), po());
    expect(s.scorePpm).toBe(15 * 10_000); // only s_qty is left
  });
  it('a pair that cannot be converted scores 0 on price and quantity', () => {
    const s = pairScore(inv({ uom: 'KG' }), po({ uom: 'PCS' }));
    expect(s.parts.price).toBe(0);
    expect(s.parts.qty).toBe(0);
    expect(s.parts.code).toBe(10_000);
  });
  it('scores in PO units: 24 pieces at 100.00 equal 2 boxes at 1200.00', () => {
    const s = pairScore(
      inv({ qtyMilli: 24_000, unitPricePaise: 10_000 }),
      po({
        uom: 'BOX',
        packSizeMilli: 12_000,
        qtyMilli: 2_000,
        unitPricePaise: 120_000,
        openQtyMilli: 2_000,
      }),
    );
    expect(s.parts).toEqual({ code: 10_000, desc: 10_000, price: 10_000, qty: 10_000 });
  });
});

describe('matchLines', () => {
  it('matches an invoice identical to its PO line by line, with no splits', () => {
    const result = matchLines(
      [
        inv({ lineNo: 1 }),
        inv({ lineNo: 2, sku: 'SOP-HND', hsn: '3401', description: 'Hand Wash 500ml' }),
      ],
      [
        po({ lineNo: 1 }),
        po({ lineNo: 2, sku: 'SOP-HND', hsn: '3401', description: 'Hand Wash 500ml' }),
      ],
    );
    expect(result.map((m) => [m.invoiceLineNo, m.poLineNo, m.status, m.split])).toEqual([
      [1, 1, 'matched', false],
      [2, 2, 'matched', false],
    ]);
  });

  it('pairs by content, not by position', () => {
    const a = { sku: 'AAA', description: 'alpha item', hsn: '1111' };
    const b = { sku: 'BBB', description: 'beta item', hsn: '2222' };
    const result = matchLines(
      [inv({ lineNo: 1, ...b }), inv({ lineNo: 2, ...a })],
      [po({ lineNo: 1, ...a }), po({ lineNo: 2, ...b })],
    );
    expect(result.map((m) => m.poLineNo)).toEqual([2, 1]);
  });

  it('leaves a line below the match floor unmatched', () => {
    const [m] = matchLines(
      [
        inv({
          sku: 'ZZZ',
          hsn: '9999',
          description: 'something else',
          unitPricePaise: 90_000,
          qtyMilli: 90_000,
        }),
      ],
      [po()],
    );
    expect(m).toMatchObject({ invoiceLineNo: 1, poLineNo: null, status: 'unmatched' });
    expect(m?.scorePpm).toBeLessThan(MATCH_FLOOR_PPM);
  });

  it('accepts a pair exactly at the floor and rejects one just below', () => {
    expect(MATCH_FLOOR_PPM).toBe(550_000);
    // code 0.35 + price 0.20 = 0.55 exactly, desc and qty zero
    const atFloor = matchLines([inv({ description: 'zzz', qtyMilli: 30_000 })], [po()]);
    expect(atFloor[0]?.scorePpm).toBe(550_000);
    expect(atFloor[0]?.status).toBe('matched');
    // one paisa off on a 100.00 price costs 0.0005 of the price part: 549,900, just under the floor
    const below = matchLines(
      [inv({ description: 'zzz', qtyMilli: 30_000, unitPricePaise: 10_001 })],
      [po()],
    );
    expect(below[0]?.scorePpm).toBe(549_900);
    expect(below[0]?.status).toBe('unmatched');
  });

  it('copes with more invoice lines than PO lines, and the reverse', () => {
    const extra = matchLines(
      [
        inv({ lineNo: 1 }),
        inv({
          lineNo: 2,
          sku: 'NEW',
          hsn: '0000',
          description: 'unlisted thing',
          unitPricePaise: 90_000,
        }),
      ],
      [po({ lineNo: 1 })],
    );
    expect(extra.map((m) => m.poLineNo)).toEqual([1, null]);
    const fewer = matchLines(
      [inv({ lineNo: 1 })],
      [po({ lineNo: 1 }), po({ lineNo: 2, sku: 'OTH', description: 'other' })],
    );
    expect(fewer.map((m) => m.poLineNo)).toEqual([1]);
  });

  it('returns nothing for an invoice with no lines, and unmatched lines for a PO with none', () => {
    expect(matchLines([], [po()])).toEqual([]);
    expect(matchLines([inv()], []).map((m) => m.status)).toEqual(['unmatched']);
  });

  it('breaks a perfect tie toward the lower PO line number', () => {
    // two identical PO lines: the invoice line must take line 1
    const result = matchLines([inv({ lineNo: 1 })], [po({ lineNo: 2 }), po({ lineNo: 1 })]);
    expect(result[0]?.poLineNo).toBe(1);
  });

  it('second pass: an unmatched line with an equal SKU joins a PO line that is already taken', () => {
    // one PO line billed as two invoice lines (split over billing)
    const result = matchLines(
      [inv({ lineNo: 1, qtyMilli: 6_000 }), inv({ lineNo: 2, qtyMilli: 4_000 })],
      [po({ lineNo: 1, qtyMilli: 10_000, openQtyMilli: 10_000 })],
    );
    expect(result.map((m) => [m.poLineNo, m.split])).toEqual([
      [1, false],
      [1, true],
    ]);
  });

  it('second pass: does not join on different SKUs', () => {
    const result = matchLines(
      [
        inv({ lineNo: 1 }),
        inv({ lineNo: 2, sku: 'OTHER', hsn: '0000', description: 'qqq', unitPricePaise: 50_000 }),
      ],
      [po({ lineNo: 1 })],
    );
    expect(result[1]).toMatchObject({ poLineNo: null, split: false, status: 'unmatched' });
  });

  it('uses the injected similarity for descriptions', () => {
    // descriptions share no tokens, so only the cosine can lift the pair over the floor
    const i = inv({
      sku: null,
      hsn: '4015',
      description: 'handwash liquid',
      unitPricePaise: 10_000,
    });
    const p = po({ description: 'soap solution refill' });
    expect(matchLines([i], [p])[0]?.scorePpm).toBe(210_000 + 200_000 + 150_000); // code 0.6, price, qty
    expect(matchLines([i], [p], { cosine: () => 1 })[0]?.parts.desc).toBe(10_000);
  });

  it('records the score parts and the total per line', () => {
    const [m] = matchLines([inv()], [po()]);
    expect(m?.parts).toEqual({ code: 10_000, desc: 10_000, price: 10_000, qty: 10_000 });
    expect(m?.scorePpm).toBe(1_000_000);
  });

  it('rejects two lines with the same line number', () => {
    expect(() => matchLines([inv({ lineNo: 1 }), inv({ lineNo: 1 })], [po()])).toThrow();
  });

  describe('properties', () => {
    const lineSpec = fc.record({
      qty: fc.integer({ min: 1_000, max: 500_000 }),
      price: fc.integer({ min: 100, max: 5_000_000 }),
    });
    const makePo = (specs: Array<{ qty: number; price: number }>): PoLine[] =>
      specs.map((s, k) => ({
        lineNo: k + 1,
        sku: `SKU${k}`,
        hsn: String(1000 + k),
        description: `item${k} widget`,
        uom: 'PCS',
        packSizeMilli: null,
        qtyMilli: s.qty,
        unitPricePaise: s.price,
        openQtyMilli: s.qty,
      }));
    const asInvoice = (p: PoLine): InvLine => ({
      lineNo: p.lineNo,
      sku: p.sku,
      hsn: p.hsn,
      description: p.description,
      uom: p.uom,
      qtyMilli: p.qtyMilli,
      unitPricePaise: p.unitPricePaise,
    });

    it('an invoice identical to its PO matches every line to its own line', async () => {
      await fc.assert(
        fc.property(fc.array(lineSpec, { minLength: 1, maxLength: 12 }), (specs) => {
          const pos = makePo(specs);
          const result = matchLines(pos.map(asInvoice), pos, { cosine: fakeCosine });
          expect(result.map((m) => m.poLineNo)).toEqual(pos.map((p) => p.lineNo));
          expect(result.every((m) => m.status === 'matched' && !m.split)).toBe(true);
        }),
      );
    });

    it('shuffling the input line order never changes the result', async () => {
      await fc.assert(
        fc.property(
          fc.array(lineSpec, { minLength: 1, maxLength: 8 }),
          fc.array(lineSpec, { minLength: 0, maxLength: 3 }),
          fc.array(fc.nat(), { minLength: 24, maxLength: 24 }),
          fc.array(fc.nat(), { minLength: 24, maxLength: 24 }),
          (specs, noise, keysA, keysB) => {
            const pos = makePo(specs);
            // an invoice that is the PO plus a few lines that look alike (many ties)
            const lines = [
              ...pos.map(asInvoice),
              ...noise.map((s, k) => ({
                ...asInvoice(makePo([s])[0] as PoLine),
                lineNo: 100 + k,
                sku: 'SKU0',
                description: 'item0 widget',
              })),
            ];
            const shuffle = <T>(xs: T[], keys: number[]): T[] =>
              xs
                .map((x, i) => ({ x, k: keys[i % keys.length] as number, i }))
                .sort((p, q) => p.k - q.k || p.i - q.i)
                .map((e) => e.x);
            const base = matchLines(lines, pos, { cosine: fakeCosine });
            const shuffled = matchLines(shuffle(lines, keysA), shuffle(pos, keysB), {
              cosine: fakeCosine,
            });
            expect(shuffled).toEqual(base);
          },
        ),
        { numRuns: 400 },
      );
    });

    it('the assignment is one-to-one apart from flagged second-pass splits', async () => {
      await fc.assert(
        fc.property(
          fc.array(lineSpec, { minLength: 1, maxLength: 6 }),
          fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 8 }),
          (specs, picks) => {
            const pos = makePo(specs);
            // invoice lines copy random PO lines, so several may want the same one
            const lines = picks.map((k, n) => ({
              ...asInvoice(pos[k % pos.length] as PoLine),
              lineNo: n + 1,
            }));
            const result = matchLines(lines, pos, { cosine: fakeCosine });
            const direct = result
              .filter((m) => m.poLineNo !== null && !m.split)
              .map((m) => m.poLineNo);
            expect(new Set(direct).size).toBe(direct.length);
            for (const m of result.filter((x) => x.split)) {
              expect(direct).toContain(m.poLineNo); // a split joins a line that is already taken
            }
          },
        ),
        { numRuns: 400 },
      );
    });
  });
});
