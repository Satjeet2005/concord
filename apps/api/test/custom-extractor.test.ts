import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ChainExtractor } from '../src/parse/chain-extractor';
import { CustomExtractor } from '../src/parse/custom-extractor';
import { PdfReadError, UnsupportedPdfError } from '../src/parse/extractor';
import { isCpuLimitError, parseBytes } from '../src/parse/parse-document';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import labels from './fixtures/parse/labels.json';
import { cmapWith, hexOf, miniPdf } from './helpers/mini-pdf';
import { compareSpans } from './helpers/same-spans';

const custom = new CustomExtractor();
const reference = new UnpdfExtractor();
const fixture = (layout: string) =>
  new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures/parse', `${layout}.pdf`)));
const layouts = Object.keys(labels);

const refuses = async (bytes: Uint8Array, why?: RegExp) => {
  const e = await custom.extract(bytes).then(
    () => null,
    (x) => x,
  );
  expect(e, 'should have been refused').toBeInstanceOf(UnsupportedPdfError);
  if (why) expect((e as UnsupportedPdfError).why).toMatch(why);
};

describe('CustomExtractor against unpdf (committed invoices, one per layout)', () => {
  it.each(layouts)('%s: same spans as unpdf (text exact, boxes within 1 pt)', async (layout) => {
    const bytes = fixture(layout);
    const [a, b] = [await custom.extract(bytes.slice()), await reference.extract(bytes.slice())];
    expect(compareSpans(a, b)).toEqual([]);
    expect(a.length).toBe(b.length);
  });

  it('does not change the caller’s buffer', async () => {
    const bytes = fixture('classic');
    const before = bytes.slice();
    await custom.extract(bytes);
    expect(bytes).toEqual(before);
  });
});

describe('CustomExtractor reads a minimal PDF', () => {
  it('returns the text, its position and its width from the font metrics', async () => {
    const pages = await custom.extract(miniPdf());
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ width: 612, height: 792 });
    const [item] = pages[0]?.items ?? [];
    expect(item?.str).toBe('Invoice Number 12345');
    // 20 glyphs of 500/1000 em at 12 pt
    expect(item?.width).toBeCloseTo(20 * 0.5 * 12, 6);
    expect(item?.height).toBeCloseTo(12, 6);
    expect(item?.transform.slice(4)).toEqual([72, 700]);
  });

  it('reads FlateDecode content and several content streams as one', async () => {
    const half = (s: string) => `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf(s)}] TJ ET`;
    const pages = await custom.extract(
      miniPdf({ contents: [half('Alpha beta gamma delta'), half('Second')] }),
    );
    expect(pages[0]?.items.map((i) => i.str).join('|')).toContain('Alpha');
    const z = deflateSync(
      Buffer.from(`BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('Compressed')}] TJ ET`),
    );
    // a Flate stream written by hand: binary body, so build it from bytes
    const head = new TextEncoder().encode(
      `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 10 0 R >>\nendobj\n`,
    );
    const base = miniPdf();
    const text = new TextDecoder('latin1').decode(base);
    const fontPart = text.slice(text.indexOf('4 0 obj'), text.indexOf('10 0 obj'));
    const streamHead = new TextEncoder().encode(
      `${fontPart}10 0 obj\n<< /Filter /FlateDecode /Length ${z.length} >>\nstream\n`,
    );
    const tail = new TextEncoder().encode(`\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n`);
    const all = new Uint8Array(head.length + streamHead.length + z.length + tail.length);
    all.set(head);
    all.set(streamHead, head.length);
    all.set(z, head.length + streamHead.length);
    all.set(tail, head.length + streamHead.length + z.length);
    const out = await custom.extract(all);
    expect(out[0]?.items[0]?.str).toBe('Compressed');
  });

  it('drops leading and trailing spaces and keeps one space between words, like pdf.js', async () => {
    const c = `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('  A B  ')}] TJ ET`;
    const pages = await custom.extract(miniPdf({ content: c }));
    expect(pages[0]?.items.map((i) => i.str)).toEqual(['A B']);
  });

  it('starts a new item at a run of spaces wider than 0.6 em', async () => {
    const c = `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('A   B')}] TJ ET`;
    const pages = await custom.extract(miniPdf({ content: c }));
    expect(pages[0]?.items.map((i) => i.str)).toEqual(['A', 'B']);
  });

  it('adds a space for a TJ gap of 0.102 to 0.6 em and starts a new item for a wider one', async () => {
    const mk = (gap: number) =>
      `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('AB')} ${-gap} ${hexOf('CD')}] TJ ET`;
    const narrow = await custom.extract(miniPdf({ content: mk(50) }));
    expect(narrow[0]?.items.map((i) => i.str)).toEqual(['ABCD']);
    const word = await custom.extract(miniPdf({ content: mk(300) }));
    expect(word[0]?.items.map((i) => i.str)).toEqual(['AB CD']);
    const wide = await custom.extract(miniPdf({ content: mk(900) }));
    expect(wide[0]?.items.map((i) => i.str)).toEqual(['AB', 'CD']);
  });

  it('a space pulled back to under 0.03 em from the last glyph closes up: one item, no space', async () => {
    // A, a 0.5 em space, then a 480/1000 em pull-back: B starts 0.02 em after A ended
    const c = `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('A ')} 480 ${hexOf('B')}] TJ ET`;
    expect((await custom.extract(miniPdf({ content: c })))[0]?.items.map((i) => i.str)).toEqual([
      'AB',
    ]);
  });

  it('a gap just under 0.6 em is one item with a space, just over it two items', async () => {
    const mk = (gap: number) =>
      `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('AB')} ${-gap} ${hexOf('CD')}] TJ ET`;
    expect(
      (await custom.extract(miniPdf({ content: mk(590) })))[0]?.items.map((i) => i.str),
    ).toEqual(['AB CD']);
    expect(
      (await custom.extract(miniPdf({ content: mk(620) })))[0]?.items.map((i) => i.str),
    ).toEqual(['AB', 'CD']);
  });

  it('a pull-back of up to 0.2 em stays in the item, a bigger one starts a new item', async () => {
    const mk = (back: number) =>
      `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('AB')} ${back} ${hexOf('CD')}] TJ ET`;
    expect(
      (await custom.extract(miniPdf({ content: mk(150) })))[0]?.items.map((i) => i.str),
    ).toEqual(['ABCD']);
    expect(
      (await custom.extract(miniPdf({ content: mk(250) })))[0]?.items.map((i) => i.str),
    ).toEqual(['AB', 'CD']);
  });

  it('adds a kerning gap under a word gap to the width, like pdf.js (a 40/1000 em pull-back on 10 pt)', async () => {
    const c = `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('AB')} 40 ${hexOf('CD')}] TJ ET`;
    const pages = await custom.extract(miniPdf({ content: c }));
    expect(pages[0]?.items[0]?.str).toBe('ABCD');
    expect(pages[0]?.items[0]?.width).toBeCloseTo(4 * 5 - 0.4, 6);
  });
});

describe('CustomExtractor is fail-closed: UNSUPPORTED_PDF, never partial text', () => {
  const text = (s: string) => `BT /F1 12 Tf 1 0 0 1 72 700 Tm [${hexOf(s)}] TJ ET`;

  it.each([
    [
      'an operator that moves text and is not modelled (Td)',
      miniPdf({ content: `BT /F1 12 Tf 10 20 Td [${hexOf('AB')}] TJ ET` }),
      /operator Td/,
    ],
    [
      'next-line operators',
      miniPdf({ content: `BT /F1 12 Tf 1 0 0 1 72 700 Tm T* [${hexOf('AB')}] TJ ET` }),
      /T\*/,
    ],
    [
      'character spacing',
      miniPdf({ content: `BT /F1 12 Tf 2 Tc 1 0 0 1 72 700 Tm [${hexOf('AB')}] TJ ET` }),
      /Tc/,
    ],
    [
      'word spacing',
      miniPdf({ content: `BT /F1 12 Tf 2 Tw 1 0 0 1 72 700 Tm [${hexOf('AB')}] TJ ET` }),
      /Tw/,
    ],
    [
      'a text render mode',
      miniPdf({ content: `BT /F1 12 Tf 3 Tr 1 0 0 1 72 700 Tm [${hexOf('AB')}] TJ ET` }),
      /Tr/,
    ],
    [
      'rotated text',
      miniPdf({ content: `BT /F1 12 Tf 0 1 -1 0 72 700 Tm [${hexOf('AB')}] TJ ET` }),
      /rotated/,
    ],
    [
      'mirrored text',
      miniPdf({ content: `BT /F1 12 Tf -1 0 0 1 72 700 Tm [${hexOf('AB')}] TJ ET` }),
      /mirrored/,
    ],
    [
      'upside-down text',
      miniPdf({ content: `BT /F1 12 Tf 1 0 0 -1 72 700 Tm [${hexOf('AB')}] TJ ET` }),
      /mirrored/,
    ],
    [
      'a quote operator',
      miniPdf({ content: `BT /F1 12 Tf 1 0 0 1 72 700 Tm ${hexOf('AB')} ' ET` }),
      /operator '/,
    ],
    ['an inline image', miniPdf({ content: `BI /W 1 /H 1 ID x EI ${text('AB')}` }), /operator BI/],
    ['marked content', miniPdf({ content: `/Span BMC ${text('AB')} EMC` }), /operator BMC/],
    [
      'a Do of something that is not an image',
      miniPdf({ content: `/X1 Do ${text('AB')}` }),
      /Do of a non-image/,
    ],
    [
      'text with no font selected',
      miniPdf({ content: `BT 1 0 0 1 72 700 Tm [${hexOf('AB')}] TJ ET` }),
      /without a font/,
    ],
    ['a font name the page does not have', miniPdf({ content: `BT /F9 12 Tf ET` }), /font F9/],
    ['an unbalanced Q', miniPdf({ content: 'Q' }), /unbalanced/],
    ['an unterminated text object', miniPdf({ content: 'BT /F1 12 Tf' }), /unbalanced/],
    ['a font that is not Type0', miniPdf({ fontSubtype: 'TrueType' }), /not Type0/],
    [
      'a font encoding other than Identity-H',
      miniPdf({ encoding: 'WinAnsiEncoding' }),
      /Identity-H/,
    ],
    ['a font without ToUnicode', miniPdf({ noToUnicode: true }), /ToUnicode/],
    [
      'a glyph with no Unicode value',
      miniPdf({ content: `BT /F1 12 Tf 1 0 0 1 72 700 Tm [<7fff>] TJ ET` }),
      /Unicode mapping/,
    ],
    [
      'an odd-length string',
      miniPdf({
        content: `BT /F1 12 Tf 1 0 0 1 72 700 Tm [<002>] TJ ET`.replace('<002>', '(abc)'),
      }),
      /odd-length/,
    ],
    [
      'a codespace other than <0000> <ffff>',
      miniPdf({ toUnicodeBody: cmapWith('').replace('<0000> <ffff>', '<00> <ff>') }),
      /codespace/,
    ],
    [
      'a CMap target that is not UTF-16',
      miniPdf({ toUnicodeBody: cmapWith('').replace('<0022> <0041>', '<0022> <41>') }),
      /UTF-16/,
    ],
    ['a rotated page', miniPdf({ pageExtra: '/Rotate 90' }), /rotated page/],
    ['a UserUnit', miniPdf({ pageExtra: '/UserUnit 2' }), /UserUnit/],
    [
      'a page box that does not start at the origin',
      miniPdf({ mediaBox: '[10 10 600 800]' }),
      /origin/,
    ],
    [
      'a CropBox that differs from the MediaBox',
      miniPdf({ pageExtra: '/CropBox [0 0 300 300]' }),
      /CropBox/,
    ],
    ['an encrypted file', miniPdf({ trailerExtra: '/Encrypt 9 0 R' }), /encrypted/],
    ['an incremental update', miniPdf({ trailerExtra: '/Prev 100' }), /incremental/],
    ['a stream filter other than Flate', miniPdf({ filter: '/Filter /LZWDecode ' }), /filter/],
    [
      'text that pdf.js would normalise (a non-breaking hyphen)',
      miniPdf({
        toUnicodeBody: cmapWith('').replace('<0022> <0041>', '<0022> <2011>'),
        content: text('A'),
      }),
      /plain set/,
    ],
    [
      'a right-to-left character',
      miniPdf({
        toUnicodeBody: cmapWith('').replace('<0022> <0041>', '<0022> <05d0>'),
        content: text('A'),
      }),
      /plain set/,
    ],
    [
      'text that pdf.js normalises (a ligature)',
      miniPdf({
        toUnicodeBody: cmapWith('').replace('<0022> <0041>', '<0022> <fb01>'),
        content: text('A'),
      }),
      /plain set/,
    ],
  ])('refuses %s', async (_name, bytes, why) => {
    await refuses(bytes, why);
  });

  it('refuses a transformation applied after text (pdf.js would not rescale the open item)', async () => {
    const c = `BT /F1 12 Tf 1 0 0 1 72 700 Tm [${hexOf('AB')}] TJ ET 2 0 0 2 0 0 cm BT /F1 12 Tf 1 0 0 1 72 600 Tm [${hexOf('CD')}] TJ ET`;
    await refuses(miniPdf({ content: c }), /cm inside or after text/);
  });

  it('drawing operators around text: q, Q and cm still scale the text that follows, and a dash array is read', async () => {
    const t = `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('AB')}] TJ ET`;
    const plain = await custom.extract(miniPdf({ content: `0 0 100 20 re f* ${t}` }));
    const scaled = await custom.extract(
      miniPdf({ content: `q 2 0 0 2 0 0 cm 0 0 5 5 re S ${t} Q` }),
    );
    const restored = await custom.extract(
      miniPdf({ content: `q 2 0 0 2 0 0 cm 0 0 5 5 re S Q ${t}` }),
    );
    const dashed = await custom.extract(
      miniPdf({ content: `[3 2] 0 d /a1.0 gs 0 0 0 rg 1 w ${t}` }),
    );
    expect(scaled[0]?.items[0]?.transform[0]).toBeCloseTo(20, 9);
    expect(scaled[0]?.items[0]?.width).toBeCloseTo(2 * 10, 9); // 2 glyphs x 0.5 em x 10 pt x 2
    expect(restored[0]?.items[0]).toEqual(plain[0]?.items[0]);
    expect(dashed[0]?.items[0]).toEqual(plain[0]?.items[0]);
  });

  it('an image XObject between text is fine (it closes the open item); a form XObject is refused', async () => {
    const t = (y: number) => `BT /F1 10 Tf 1 0 0 1 10 ${y} Tm [${hexOf('AB')}] TJ ET`;
    const ok = await custom.extract(
      miniPdf({ xobjects: true, content: `${t(10)} /Im1 Do ${t(30)}` }),
    );
    expect(ok[0]?.items.map((i) => i.str)).toEqual(['AB', 'AB']);
    const drawn = await custom.extract(
      miniPdf({ xobjects: true, content: `0 0 5 5 re f* /Im1 Do ${t(10)}` }),
    );
    expect(drawn[0]?.items.map((i) => i.str)).toEqual(['AB']);
    await refuses(miniPdf({ xobjects: true, content: `${t(10)} /Fm1 Do` }), /non-image/);
    await refuses(miniPdf({ content: `${t(10)} /Im1 Do` }), /non-image/);
  });

  it('refuses a cm with the wrong number of operands and an unknown operator among drawing operators', async () => {
    const t = `BT /F1 10 Tf 1 0 0 1 10 10 Tm [${hexOf('AB')}] TJ ET`;
    await refuses(miniPdf({ content: `1 0 0 1 0 cm ${t}` }), /operands of cm/);
    await refuses(miniPdf({ content: `1 2 0 0 1 0 0 cm ${t}` }), /operands of cm/);
    await refuses(miniPdf({ content: `0 0 5 5 re f* 3 sh ${t}` }), /operator sh/);
    // delimiter-adjacent tokens are not the fast path's shape: the full lexer reads them the same way
    const glued = await custom.extract(miniPdf({ content: `q/a1.0 gs ${t} Q` }));
    expect(glued[0]?.items[0]?.str).toBe('AB');
  });

  it('refuses a file with an object defined twice (an update it cannot order)', async () => {
    const twice = miniPdf({
      extraObjects: ['1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'],
    });
    await refuses(twice, /defined twice/);
  });

  it('refuses things that are not PDFs, an empty file and a truncated one, with UNSUPPORTED_PDF', async () => {
    await refuses(new Uint8Array(), /header/);
    await refuses(new TextEncoder().encode('hello'), /header/);
    const good = fixture('classic');
    for (const cut of [10, 100, 300, Math.floor(good.length / 2), good.length - 120]) {
      await refuses(good.slice(0, cut));
    }
  });

  it('refuses a decompression bomb instead of inflating it', async () => {
    const big = deflateSync(Buffer.alloc(20 * 1024 * 1024));
    const head = miniPdf();
    const text = new TextDecoder('latin1').decode(head);
    const cut = text.indexOf('10 0 obj');
    const body = new TextEncoder().encode(text.slice(0, cut));
    const mid = new TextEncoder().encode(
      `10 0 obj\n<< /Filter /FlateDecode /Length ${big.length} >>\nstream\n`,
    );
    const tail = new TextEncoder().encode('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n');
    const all = new Uint8Array(body.length + mid.length + big.length + tail.length);
    all.set(body);
    all.set(mid, body.length);
    all.set(big, body.length + mid.length);
    all.set(tail, body.length + mid.length + big.length);
    await refuses(all, /decompressed size/);
  });

  it('turns every kind of failure into UnsupportedPdfError: a pseudo-random byte flip never throws anything else or yields different text', async () => {
    const good = fixture('classic');
    const want = (await custom.extract(good.slice())).map((p) =>
      p.items.map((i) => i.str).join('|'),
    );
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    let refused = 0;
    for (let k = 0; k < 150; k++) {
      const bytes = good.slice();
      const flips = 1 + (rnd() % 3);
      for (let f = 0; f < flips; f++) bytes[rnd() % bytes.length] = rnd() & 255;
      try {
        const got = (await custom.extract(bytes)).map((p) => p.items.map((i) => i.str).join('|'));
        // a flip in unused bytes (a font program, padding) changes nothing; it must not change the text
        expect(got).toEqual(want);
      } catch (e) {
        expect(e).toBeInstanceOf(UnsupportedPdfError);
        refused++;
      }
    }
    expect(refused).toBeGreaterThan(0);
  });

  it('carries no document text in the reason', async () => {
    const e = await custom
      .extract(
        miniPdf({
          content: `BT /F1 12 Tf 10 20 Td [${hexOf('SECRET-GSTIN-27AAPFU0939F1ZV')}] TJ ET`,
        }),
      )
      .catch((x) => x);
    expect(String(e.why)).not.toMatch(/SECRET|27AAPFU/);
  });
});

describe('ChainExtractor: custom first, unpdf only on UNSUPPORTED_PDF', () => {
  const logs: string[] = [];
  const chain = () => new ChainExtractor(custom, reference, (l) => logs.push(l));

  it('serves a supported file with the custom extractor and says so', async () => {
    logs.length = 0;
    const r = await chain().extractNamed(fixture('classic'));
    expect(r.extractor).toBe('custom');
    expect(logs).toEqual([]);
  });

  it('falls back to unpdf on UNSUPPORTED_PDF, logs why and names unpdf', async () => {
    logs.length = 0;
    // a file the custom reader refuses and unpdf reads: the classic invoice with its CropBox changed is
    // not easy to forge, so use a stub that refuses and the real unpdf behind it
    const refuser = {
      name: 'custom',
      extract: async () => {
        throw new UnsupportedPdfError('test reason');
      },
    };
    const r = await new ChainExtractor(refuser, reference, (l) => logs.push(l)).extractNamed(
      fixture('classic'),
    );
    expect(r.extractor).toBe('unpdf');
    expect(r.pages.length).toBe(1);
    expect(logs).toEqual(['parse: custom UNSUPPORTED_PDF (test reason); falling back to unpdf']);
  });

  it('does not fall back on any other error from the first extractor', async () => {
    const broken = {
      name: 'custom',
      extract: async () => {
        throw new PdfReadError('Corrupt');
      },
    };
    await expect(
      new ChainExtractor(broken, reference, () => {}).extractNamed(fixture('classic')),
    ).rejects.toBeInstanceOf(PdfReadError);
    const bug = {
      name: 'custom',
      extract: async () => {
        throw new Error('boom');
      },
    };
    await expect(
      new ChainExtractor(bug, reference, () => {}).extractNamed(fixture('classic')),
    ).rejects.toThrow('boom');
  });

  it('a file neither reads is PDF_UNREADABLE (the fallback decides)', async () => {
    const r = await parseBytes('d', new TextEncoder().encode('%PDF-1.4 not really'), chain());
    expect(r).toMatchObject({ ok: false, reason: 'PDF_UNREADABLE', extractor: 'unpdf' });
  });

  it('parseBytes reports which extractor served the document', async () => {
    const r = await parseBytes('d', fixture('tally'), chain());
    expect(r).toMatchObject({ ok: true, extractor: 'custom' });
  });

  it('reports PARSE_CPU_LIMIT when the fallback runs over the CPU limit', async () => {
    const refuser = {
      name: 'custom',
      extract: async () => {
        throw new UnsupportedPdfError('x');
      },
    };
    const slow = {
      name: 'unpdf',
      extract: async () => {
        throw new Error('Worker exceeded CPU time limit.');
      },
    };
    const r = await parseBytes('d', new Uint8Array(4), new ChainExtractor(refuser, slow, () => {}));
    expect(r).toMatchObject({ ok: false, reason: 'PARSE_CPU_LIMIT', extractor: 'unpdf' });
    expect(isCpuLimitError(new Error('Worker exceeded CPU time limit.'))).toBe(true);
    expect(isCpuLimitError(new Error('exceeded the CPU limit'))).toBe(true);
    expect(isCpuLimitError(new Error('invalid xref'))).toBe(false);
    expect(isCpuLimitError('string')).toBe(false);
  });
});
