/**
 * A tiny PDF writer for the T-16b tests: one page, one Type0 (Identity-H) font whose two-byte code
 * for a printable ASCII character is its code point minus 31 (space is <0001>), every glyph 600/1000
 * wide, uncompressed streams. Options add the constructs the custom extractor must refuse.
 */
export const hexOf = (text: string): string =>
  `<${[...text].map((c) => (c.charCodeAt(0) - 31).toString(16).padStart(4, '0')).join('')}>`;

export interface MiniOptions {
  /** The page's content stream (default: one line of text at 12 pt). */
  content?: string;
  /** Several content streams instead of `content`. */
  contents?: string[];
  mediaBox?: string;
  pageExtra?: string;
  fontExtra?: string;
  encoding?: string;
  fontSubtype?: string;
  toUnicodeBody?: string;
  /** Extra text for the trailer dictionary, or the whole trailer line when `rawTrailer` is set. */
  trailerExtra?: string;
  /** Objects appended after the standard ones, as full `N 0 obj ... endobj` text. */
  extraObjects?: string[];
  /** Skip the ToUnicode entry. */
  noToUnicode?: boolean;
  filter?: string;
  /** Adds an image XObject /Im1 and a form XObject /Fm1 to the page resources. */
  xobjects?: boolean;
}

const cmap = (extra = ''): string => {
  const rows: string[] = [];
  for (let c = 32; c < 127; c++)
    rows.push(`<${(c - 31).toString(16).padStart(4, '0')}> <${c.toString(16).padStart(4, '0')}>`);
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CMapName /Test def
1 begincodespacerange
<0000> <ffff>
endcodespacerange
${rows.length} beginbfchar
${rows.join('\n')}
endbfchar
${extra}endcmap
end
end
`;
};

export function miniPdf(o: MiniOptions = {}): Uint8Array {
  const content =
    o.content ?? `BT /F1 12 Tf 1 0 0 1 72 700 Tm [${hexOf('Invoice Number 12345')}] TJ ET`;
  const contents = o.contents ?? [content];
  const objs: string[] = [];
  const stream = (dict: string, body: string) =>
    `<< ${dict}/Length ${body.length} >>\nstream\n${body}\nendstream`;
  const contentRefs = contents.map((_, i) => `${10 + i} 0 R`);
  objs.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objs.push(`2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`);
  objs.push(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox ${o.mediaBox ?? '[0 0 612 792]'} /Resources << /Font << /F1 4 0 R >> ${o.xobjects ? '/XObject << /Im1 7 0 R /Fm1 8 0 R >>' : ''} >> /Contents ${
      contents.length === 1 ? contentRefs[0] : `[${contentRefs.join(' ')}]`
    } ${o.pageExtra ?? ''} >>\nendobj\n`,
  );
  objs.push(
    `4 0 obj\n<< /Type /Font /Subtype /${o.fontSubtype ?? 'Type0'} /BaseFont /TEST /Encoding /${o.encoding ?? 'Identity-H'} ${
      o.noToUnicode ? '' : '/ToUnicode 6 0 R '
    }/DescendantFonts [5 0 R] ${o.fontExtra ?? ''} >>\nendobj\n`,
  );
  objs.push(
    `5 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /TEST /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>\nendobj\n`,
  );
  objs.push(`6 0 obj\n${stream('', o.toUnicodeBody ?? cmap())}\nendobj\n`);
  if (o.xobjects) {
    objs.push(
      `7 0 obj\n${stream('/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 ', 'x')}\nendobj\n`,
    );
    objs.push(
      `8 0 obj\n${stream('/Type /XObject /Subtype /Form /BBox [0 0 10 10] ', 'q Q')}\nendobj\n`,
    );
  }
  contents.forEach((c, i) => {
    objs.push(`${10 + i} 0 obj\n${stream(o.filter ?? '', c)}\nendobj\n`);
  });
  objs.push(...(o.extraObjects ?? []));
  const text = `%PDF-1.7\n${objs.join('')}trailer\n<< /Root 1 0 R /Size 20 ${o.trailerExtra ?? ''} >>\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

export const cmapWith = cmap;
