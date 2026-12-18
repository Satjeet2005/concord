import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildSpans,
  MAX_SPAN_CHARS,
  noTextLayerPages,
  type RawPage,
  type RawTextItem,
  spanText,
} from '../src/spans';

const H = 600; // page height used by the helpers
/** An item whose baseline is `top` points below the top edge, at x, with a font height of 10. */
const item = (str: string, x: number, top: number, width?: number, height = 10): RawTextItem => ({
  str,
  transform: [height, 0, 0, height, x, H - top],
  width: width ?? str.length * 5,
  height,
});
const page = (items: RawTextItem[], width = 800): RawPage => ({ width, height: H, items });
const texts = (p: RawPage[]) => buildSpans('doc_1', p).spans.map((s) => s.text);

describe('buildSpans: coordinates', () => {
  it('converts to a top-left origin: y = pageHeight - f - height', () => {
    const doc = buildSpans('d', [
      {
        width: 595.27,
        height: 595.27,
        items: [
          { str: 'TAX INVOICE', transform: [14, 0, 0, 14, 34.3, 546], width: 88.9, height: 14 },
        ],
      },
    ]);
    expect(doc.spans[0]).toMatchObject({
      text: 'TAX INVOICE',
      x: 34.3,
      y: 35.3,
      w: 88.9,
      h: 14,
      page: 1,
      id: 1,
    });
    expect(doc.pages).toEqual([{ n: 1, width: 595.3, height: 595.3 }]);
  });

  it('rounds geometry to one decimal place', () => {
    const doc = buildSpans('d', [
      page([
        { str: 'ab', transform: [10, 0, 0, 10, 10.123456, 400.98765], width: 10.06, height: 10 },
      ]),
    ]);
    const s = doc.spans[0];
    expect([s?.x, s?.y, s?.w]).toEqual([10.1, 189, 10.1]);
  });
});

describe('buildSpans: merging on a line', () => {
  it('joins neighbours whose gap is under 1.5 character widths, with no space for a hairline gap', () => {
    // 'Invoice' is 35 wide (5 per character) and 'No.' starts at 38: a gap of 3 is under 1.5
    // characters (merge) and over 0.3 of one (a space)
    expect(texts([page([item('Invoice', 0, 100, 35), item('No.', 38, 100, 15)])])).toEqual([
      'Invoice No.',
    ]);
    expect(texts([page([item('AB', 0, 100, 10), item('CD', 10.5, 100, 10)])])).toEqual(['ABCD']);
  });

  it('keeps a space when the gap is a visible word space', () => {
    // char width 5, gap 5: one space
    expect(texts([page([item('Invoice', 0, 100, 35), item('No.', 40, 100, 15)])])).toEqual([
      'Invoice No.',
    ]);
  });

  it('does not add a second space when an item already carries one', () => {
    expect(texts([page([item('Invoice ', 0, 100, 40), item('No.', 41, 100, 15)])])).toEqual([
      'Invoice No.',
    ]);
  });

  it('splits at a gap of 1.5 character widths or more (a column gap)', () => {
    // two items of char width 5; gap 7.5 is not under 1.5 x 5
    expect(texts([page([item('Qty', 0, 100, 15), item('UoM', 22.5, 100, 15)])])).toEqual([
      'Qty',
      'UoM',
    ]);
    expect(texts([page([item('Qty', 0, 100, 15), item('UoM', 22.4, 100, 15)])])).toEqual([
      'Qty UoM',
    ]);
  });

  it('drops empty and whitespace-only items and never bridges a column gap with them', () => {
    const spans = texts([
      page([
        item('S.No', 40, 100, 19),
        item('', 40, 100, 0),
        item(' ', 60, 100, 36, 0),
        item('SKU', 87, 100, 17),
      ]),
    ]);
    expect(spans).toEqual(['S.No', 'SKU']);
  });

  it('puts items on the same line when their baselines differ by less than 2 points, not 2', () => {
    expect(texts([page([item('A', 0, 100, 5), item('B', 6, 101.9, 5)])])).toEqual(['AB']);
    expect(texts([page([item('A', 0, 100, 5), item('B', 6, 102, 5)])])).toEqual(['A', 'B']);
  });

  it('merges a large and a small font on one baseline (the baseline, not the top, decides the line)', () => {
    const big: RawTextItem = {
      str: 'TOTAL',
      transform: [20, 0, 0, 20, 0, H - 100],
      width: 50,
      height: 20,
    };
    const small = item('Rs', 54, 100, 10, 8);
    const out = buildSpans('d', [page([big, small])]).spans;
    expect(out.map((s) => s.text)).toEqual(['TOTAL Rs']);
    expect(out[0]?.h).toBe(20); // the tallest item
  });
});

describe('buildSpans: the 120 character cap', () => {
  it('starts a new span rather than grow past 120 characters', () => {
    const a = 'a'.repeat(100);
    const b = 'b'.repeat(30);
    const out = texts([page([item(a, 0, 100, 500), item(b, 501, 100, 150)])]);
    expect(out).toEqual([a, b]);
  });

  it('merges up to exactly 120 characters and splits at 121', () => {
    const sixty = 'a'.repeat(60);
    // hairline gaps: the pieces would merge without a space, so the cap alone decides
    expect(texts([page([item(sixty, 0, 100, 300), item(sixty, 300.5, 100, 300)])])).toEqual([
      sixty + sixty,
    ]);
    const sixtyOne = 'b'.repeat(61);
    expect(texts([page([item(sixty, 0, 100, 300), item(sixtyOne, 300.5, 100, 305)])])).toEqual([
      sixty,
      sixtyOne,
    ]);
  });

  it('splits a single long item at a space, each piece at most 120 characters, left to right', () => {
    const words = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' '); // 250+ chars
    const doc = buildSpans('d', [page([item(words, 10, 100, words.length * 5)])]);
    expect(doc.spans.length).toBeGreaterThan(2);
    for (const s of doc.spans) expect(s.text.length).toBeLessThanOrEqual(MAX_SPAN_CHARS);
    expect(doc.spans.map((s) => s.text).join(' ')).toBe(words);
    const xs = doc.spans.map((s) => s.x);
    expect(xs).toEqual([...xs].sort((p, q) => p - q));
    expect(xs[0]).toBe(10);
  });

  it('splits a 200 character token with no space at exactly 120', () => {
    const t = 'x'.repeat(200);
    expect(texts([page([item(t, 0, 100, 1000)])]).map((s) => s.length)).toEqual([120, 80]);
  });
});

describe('buildSpans: reading order and ids', () => {
  it('sorts by page, then line top to bottom, then x, and numbers from 1', () => {
    const p1 = page([
      item('c', 300, 200),
      item('a', 10, 100),
      item('b', 200, 100),
      item('d', 10, 200),
    ]);
    const p2 = page([item('e', 50, 50)]);
    const doc = buildSpans('d', [p1, p2]);
    expect(doc.spans.map((s) => [s.id, s.page, s.text])).toEqual([
      [1, 1, 'a'],
      [2, 1, 'b'],
      [3, 1, 'd'],
      [4, 1, 'c'],
      [5, 2, 'e'],
    ]);
  });

  it('is the same whatever order the items arrive in', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            str: fc.stringMatching(/^[A-Za-z0-9 ,./-]{1,30}$/),
            x: fc.integer({ min: 0, max: 700 }),
            top: fc.integer({ min: 10, max: 500 }),
          }),
          { minLength: 1, maxLength: 40 },
        ),
        fc.integer(),
        (rows, seed) => {
          const items = rows.map((r) => item(r.str, r.x, r.top));
          const shuffled = [...items].sort(
            (a, b) => ((a.width * 31 + seed) % 7) - ((b.width * 17 + seed) % 7),
          );
          expect(buildSpans('d', [page(shuffled)])).toEqual(buildSpans('d', [page(items)]));
        },
      ),
    );
  });

  it('keeps every non-space character, numbers spans 1..n, and respects the cap', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            str: fc.stringMatching(/^[A-Za-z0-9 ,./-]{0,200}$/),
            x: fc.integer({ min: 0, max: 700 }),
            top: fc.integer({ min: 10, max: 500 }),
          }),
          { maxLength: 30 },
        ),
        (rows) => {
          const doc = buildSpans('d', [page(rows.map((r) => item(r.str, r.x, r.top)))]);
          const strip = (s: string) => [...s.replace(/\s/g, '')].sort().join('');
          expect(strip(doc.spans.map((s) => s.text).join(''))).toBe(
            strip(rows.map((r) => r.str).join('')),
          );
          expect(doc.spans.map((s) => s.id)).toEqual(doc.spans.map((_, i) => i + 1));
          for (const s of doc.spans) expect(s.text.length).toBeLessThanOrEqual(MAX_SPAN_CHARS);
        },
      ),
    );
  });
});

describe('tiny text and the text layer', () => {
  it('marks text under 2 points tall as tiny, and 2 points as not tiny', () => {
    const doc = buildSpans('d', [
      page([item('hidden', 0, 100, 30, 1.9), item('shown', 0, 200, 25, 2)]),
    ]);
    expect(doc.spans.map((s) => [s.text, s.tiny])).toEqual([
      ['hidden', true],
      ['shown', false],
    ]);
  });

  it('flags a page with under 20 characters of text, counting no whitespace', () => {
    const pages = [
      page([item('a'.repeat(20), 0, 100)]),
      page([item('a'.repeat(19), 0, 100)]),
      page([item(`${'a'.repeat(10)}          ${'b'.repeat(9)}`, 0, 100, 300)]),
      page([]),
    ];
    expect(noTextLayerPages(buildSpans('d', pages))).toEqual([2, 3, 4]);
  });

  it('counts a page with no spans as having no text layer', () => {
    expect(noTextLayerPages(buildSpans('d', [page([])]))).toEqual([1]);
  });
});

describe('spanText', () => {
  it('joins spans in reading order, with a line break between lines and a space within one', () => {
    const doc = buildSpans('d', [
      page([
        item('Invoice No.:', 0, 100, 60),
        item('INV81', 100, 100, 25),
        item('GSTIN:', 0, 120, 30),
      ]),
    ]);
    expect(spanText(doc)).toBe('Invoice No.: INV81\nGSTIN:');
    expect(spanText(doc, [3])).toBe('GSTIN:');
    expect(spanText(doc, [3, 1])).toBe('Invoice No.:\nGSTIN:'); // ids are read in reading order
  });
});
