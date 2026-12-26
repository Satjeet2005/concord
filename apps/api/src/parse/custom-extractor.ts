import type { RawPage } from '@concord/core';
import { parseToUnicode } from './cmap';
import { runContent, type Type0Font } from './content';
import type { PdfTextExtractor } from './extractor';
import { PdfFile } from './pdf-file';
import { type Dict, Name, type PdfValue, UnsupportedPdfError, unsupported } from './pdf-syntax';

/** More pages than this is not read here; the parse step rejects over 10 anyway (PRD Security). */
const MAX_PAGES_READ = 64;
const NEWLINE = Uint8Array.of(10);

function joinBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const num = (v: PdfValue | undefined, what: string): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : unsupported(what);

/**
 * The T-16b extractor: reads the text layer of the PDFs the generator (WeasyPrint) writes, in a
 * few milliseconds of CPU instead of unpdf's tens. It is fail-closed (decision 0024): whatever it
 * does not fully understand throws `UnsupportedPdfError`, never partial or guessed text, so the
 * chain can hand that file to unpdf. Every exception, expected or not, becomes UNSUPPORTED_PDF.
 */
export class CustomExtractor implements PdfTextExtractor {
  readonly name = 'custom';

  async extract(bytes: Uint8Array): Promise<RawPage[]> {
    try {
      return await this.read(bytes);
    } catch (e) {
      if (e instanceof UnsupportedPdfError) throw e;
      throw new UnsupportedPdfError(
        `unexpected ${e instanceof Error ? e.name : 'error'} while reading`,
      );
    }
  }

  private async read(bytes: Uint8Array): Promise<RawPage[]> {
    const file = await PdfFile.open(bytes);
    const root = file.dict(file.trailer.Root, 'document root');
    const pages: Array<{ page: Dict; inherited: Dict }> = [];
    this.collect(file, root.Pages, {}, pages, 0);
    if (pages.length === 0) return unsupported('no pages');
    if (pages.length > MAX_PAGES_READ) return unsupported('too many pages for this reader');

    const fontCache = new Map<number | Dict, Type0Font>();
    const out: RawPage[] = [];
    for (const { page, inherited } of pages) {
      const box = pageBox(file, page, inherited);
      const resources = file.dict(page.Resources ?? inherited.Resources, 'resources');
      const fonts = new Map<string, Type0Font>();
      const fontDict =
        resources.Font === undefined ? {} : file.dict(resources.Font, 'font resources');
      for (const [name, ref] of Object.entries(fontDict)) {
        const f = await this.font(file, ref, fontCache);
        fonts.set(name, f);
      }
      const xobjects =
        resources.XObject === undefined ? ({} as Dict) : file.dict(resources.XObject, 'xobjects');
      const isImage = (n: string): boolean => {
        const x = xobjects[n];
        if (x === undefined) return false;
        const g = file.stream(x, 'xobject');
        return g.dict.Subtype instanceof Name && g.dict.Subtype.v === 'Image';
      };
      const streams = this.contents(file, page.Contents);
      // A page's content streams are one stream cut at token boundaries (PDF 32000, 7.8.2).
      const parts: Uint8Array[] = [];
      for (const st of streams) parts.push(await file.decode(st), NEWLINE);
      const items = runContent(joinBytes(parts), fonts, isImage, { width: box.w, height: box.h });
      out.push({ width: box.w, height: box.h, items });
    }
    return out;
  }

  private collect(
    file: PdfFile,
    node: PdfValue | undefined,
    inherited: Dict,
    out: Array<{ page: Dict; inherited: Dict }>,
    depth: number,
  ): void {
    if (depth > 16) unsupported('page tree too deep');
    const d = file.dict(node, 'page tree node');
    const here: Dict = { ...inherited };
    for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate'])
      if (d[k] !== undefined) here[k] = d[k];
    const type = d.Type instanceof Name ? d.Type.v : '';
    if (type === 'Pages') {
      const kids = file.get(d.Kids);
      if (!Array.isArray(kids)) unsupported('Kids is not an array');
      for (const k of kids) this.collect(file, k, here, out, depth + 1);
    } else if (type === 'Page') {
      out.push({ page: d, inherited: here });
      if (out.length > MAX_PAGES_READ) unsupported('too many pages for this reader');
    } else unsupported('page tree node of an unknown type');
  }

  private contents(file: PdfFile, c: PdfValue | undefined) {
    const v = file.get(c);
    if (v === null) return [];
    if (Array.isArray(v)) return v.map((s) => file.stream(s, 'page content'));
    return [file.stream(c, 'page content')];
  }

  private async font(
    file: PdfFile,
    ref: PdfValue,
    cache: Map<number | Dict, Type0Font>,
  ): Promise<Type0Font> {
    const d = file.dict(ref, 'font');
    const hit = cache.get(d);
    if (hit) return hit;
    if (!(d.Subtype instanceof Name && d.Subtype.v === 'Type0'))
      return unsupported('font is not Type0');
    if (
      !(file.get(d.Encoding) instanceof Name && (file.get(d.Encoding) as Name).v === 'Identity-H')
    )
      return unsupported('font encoding is not Identity-H');
    if (d.ToUnicode === undefined) return unsupported('font has no ToUnicode map');
    const desc = file.get(d.DescendantFonts);
    if (!Array.isArray(desc) || desc.length !== 1) return unsupported('font descendants');
    const cid = file.dict(desc[0], 'descendant font');
    if (
      !(
        cid.Subtype instanceof Name &&
        (cid.Subtype.v === 'CIDFontType2' || cid.Subtype.v === 'CIDFontType0')
      )
    )
      return unsupported('descendant font type');
    if (cid.W2 !== undefined || cid.DW2 !== undefined) return unsupported('vertical metrics');
    const dw = cid.DW === undefined ? 1000 : num(file.get(cid.DW) as PdfValue, 'DW');
    const widths = new Map<number, number>();
    const w = file.get(cid.W);
    if (w !== null && !Array.isArray(w)) return unsupported('W is not an array');
    const arr = (w ?? []) as PdfValue[];
    for (let i = 0; i < arr.length; ) {
      const first = num(arr[i], 'W entry');
      const next = file.get(arr[i + 1]);
      if (Array.isArray(next)) {
        next.forEach((x, k) => {
          widths.set(first + k, num(file.get(x) as PdfValue, 'W width'));
        });
        i += 2;
      } else {
        const last = num(next as PdfValue, 'W range');
        const wd = num(arr[i + 2], 'W width');
        if (last < first || last - first > 0xffff) return unsupported('W range');
        for (let c = first; c <= last; c++) widths.set(c, wd);
        i += 3;
      }
    }
    const toUnicode = parseToUnicode(await file.decode(file.stream(d.ToUnicode, 'ToUnicode')));
    const font: Type0Font = {
      name: baseName(d, file),
      toUnicode,
      width: (c) => widths.get(c) ?? dw,
    };
    cache.set(d, font);
    return font;
  }
}

function baseName(d: Dict, file: PdfFile): string {
  const n = file.get(d.BaseFont);
  return n instanceof Name ? n.v : '';
}

function pageBox(file: PdfFile, page: Dict, inherited: Dict): { w: number; h: number } {
  const rot = file.get(inherited.Rotate);
  if (rot !== null && rot !== 0) return unsupported('rotated page');
  if (page.UserUnit !== undefined) return unsupported('UserUnit');
  const media = box(file, inherited.MediaBox, 'MediaBox');
  if (inherited.CropBox !== undefined) {
    const crop = box(file, inherited.CropBox, 'CropBox');
    if (crop.some((v, i) => v !== media[i])) return unsupported('CropBox differs from MediaBox');
  }
  if (media[0] !== 0 || media[1] !== 0) return unsupported('page box does not start at the origin');
  const [, , w, h] = media;
  if (!(w > 0 && h > 0)) return unsupported('empty page');
  return { w, h };
}

function box(
  file: PdfFile,
  v: PdfValue | undefined,
  what: string,
): [number, number, number, number] {
  const a = file.get(v);
  if (!Array.isArray(a) || a.length !== 4) return unsupported(`${what} is not four numbers`);
  const n = a.map((x) => num(file.get(x) as PdfValue, what));
  return [n[0] as number, n[1] as number, n[2] as number, n[3] as number];
}
