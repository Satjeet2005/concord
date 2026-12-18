/**
 * Turns the text items a PDF parser returns into spans: reading-ordered pieces of text with a box.
 * Pure: it takes plain numbers, so the PDF library stays in the Worker (PRD "Ingestion and PDF
 * parsing", Parse). Spans are what the model cites and what code later checks values against.
 */

/** One text item as pdf.js reports it: `transform` is [a, b, c, d, e, f], baseline-left at (e, f). */
export interface RawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

export interface RawPage {
  width: number;
  height: number;
  items: RawTextItem[];
}

export interface Span {
  /** 1-based, in reading order across the whole document. */
  id: number;
  page: number;
  text: string;
  /** Top-left origin, PDF points, one decimal. `y + h` is the baseline. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Text under 2 points tall: logged as a signal only. */
  tiny: boolean;
}

export interface ParsedDocument {
  docId: string;
  pages: Array<{ n: number; width: number; height: number }>;
  spans: Span[];
}

export const MAX_SPAN_CHARS = 120;
/** Baselines closer than this are one line. */
export const LINE_TOLERANCE_PT = 2;
/** Neighbours merge when the gap is under this many average character widths. */
export const MERGE_GAP_CHARS = 1.5;
/** A gap of at least this many character widths keeps a space between merged items. */
const SPACE_GAP_CHARS = 0.3;
export const TINY_PT = 2;
export const MIN_PAGE_CHARS = 20;

const round1 = (n: number): number => Math.round(n * 10) / 10;

interface Piece {
  text: string;
  x: number;
  right: number;
  /** Distance from the page top to the baseline. */
  baseline: number;
  height: number;
}

const charWidth = (text: string, width: number): number => {
  const n = [...text].filter((c) => !/\s/.test(c)).length;
  return n > 0 ? width / n : 0;
};

/** Cut `text` into pieces of at most MAX_SPAN_CHARS, at the last space that fits when there is one. */
function chunk(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > MAX_SPAN_CHARS) {
    const cut = rest.lastIndexOf(' ', MAX_SPAN_CHARS);
    const at = cut > 0 ? cut : MAX_SPAN_CHARS;
    out.push(rest.slice(0, at));
    rest = rest.slice(cut > 0 ? at + 1 : at);
  }
  if (rest.length > 0) out.push(rest);
  return out;
}

function toPieces(p: RawPage): Piece[] {
  const pieces: Piece[] = [];
  for (const it of p.items) {
    if (it.str.trim() === '') continue;
    const [, , , , e = 0, f = 0] = it.transform;
    const baseline = p.height - f;
    const parts = chunk(it.str);
    // A long item is cut into parts whose boxes share the item's width in proportion to length.
    const total = it.str.length;
    let used = 0;
    for (const part of parts) {
      const x = e + (it.width * used) / total;
      const w = (it.width * part.length) / total;
      pieces.push({ text: part, x, right: x + w, baseline, height: it.height });
      used += part.length + (used + part.length < total ? 1 : 0);
    }
  }
  return pieces;
}

function groupLines(pieces: Piece[]): Piece[][] {
  const sorted = [...pieces].sort(
    (a, b) =>
      a.baseline - b.baseline || a.x - b.x || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0),
  );
  const lines: Piece[][] = [];
  for (const piece of sorted) {
    const line = lines[lines.length - 1];
    const anchor = line?.[0];
    if (line && anchor && piece.baseline - anchor.baseline < LINE_TOLERANCE_PT) line.push(piece);
    else lines.push([piece]);
  }
  return lines.map((l) =>
    l.sort((a, b) => a.x - b.x || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0)),
  );
}

function mergeLine(line: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const piece of line) {
    const prev = out[out.length - 1];
    if (!prev) {
      out.push({ ...piece });
      continue;
    }
    const avg =
      (charWidth(prev.text, prev.right - prev.x) + charWidth(piece.text, piece.right - piece.x)) /
      2;
    const gap = piece.x - prev.right;
    const joined = gap < MERGE_GAP_CHARS * avg;
    const glue =
      gap >= SPACE_GAP_CHARS * avg && !prev.text.endsWith(' ') && !piece.text.startsWith(' ')
        ? ' '
        : '';
    if (joined && prev.text.length + glue.length + piece.text.length <= MAX_SPAN_CHARS) {
      prev.text += glue + piece.text;
      prev.right = Math.max(prev.right, piece.right);
      prev.height = Math.max(prev.height, piece.height);
    } else {
      out.push({ ...piece });
    }
  }
  return out;
}

/** Spans for every page, in reading order, numbered from 1. */
export function buildSpans(docId: string, pages: RawPage[]): ParsedDocument {
  const spans: Span[] = [];
  pages.forEach((p, i) => {
    for (const line of groupLines(toPieces(p))) {
      for (const m of mergeLine(line)) {
        const text = m.text.trim();
        if (text === '') continue;
        spans.push({
          id: spans.length + 1,
          page: i + 1,
          text,
          x: round1(m.x),
          y: round1(m.baseline - m.height),
          w: round1(m.right - m.x),
          h: round1(m.height),
          tiny: m.height < TINY_PT,
        });
      }
    }
  });
  return {
    docId,
    pages: pages.map((p, i) => ({ n: i + 1, width: round1(p.width), height: round1(p.height) })),
    spans,
  };
}

/** Pages (1-based) with fewer than 20 non-space characters: the document has no text layer there. */
export function noTextLayerPages(doc: ParsedDocument): number[] {
  const chars = new Map<number, number>();
  for (const s of doc.spans) {
    chars.set(s.page, (chars.get(s.page) ?? 0) + [...s.text].filter((c) => !/\s/.test(c)).length);
  }
  return doc.pages.filter((p) => (chars.get(p.n) ?? 0) < MIN_PAGE_CHARS).map((p) => p.n);
}

/**
 * The text of the given spans (all when `ids` is omitted) in reading order: a space between spans
 * on one line, a line break between lines.
 */
export function spanText(doc: ParsedDocument, ids?: number[]): string {
  const want = ids ? new Set(ids) : null;
  let out = '';
  let prev: Span | undefined;
  for (const s of doc.spans) {
    if (want && !want.has(s.id)) continue;
    if (prev) {
      const sameLine =
        prev.page === s.page && Math.abs(prev.y + prev.h - (s.y + s.h)) < LINE_TOLERANCE_PT;
      out += sameLine ? ' ' : '\n';
    }
    out += s.text;
    prev = s;
  }
  return out;
}
