import type { RawTextItem } from '@concord/core';
import { Keyword, Lexer, Name, PdfString, type PdfValue, unsupported } from './pdf-syntax';

/** A font the interpreter can read: two-byte codes, a code-to-text map and per-code advance widths. */
export interface Type0Font {
  /** The font's BaseFont name; two fonts with the same name count as one when grouping text. */
  name: string;
  toUnicode: Map<number, string>;
  /** Advance width of a code in 1/1000 text space units. */
  width(code: number): number;
}

/** [a b c d e f] row-vector matrix, PDF convention: x' = a x + c y + e, y' = b x + d y + f. */
type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];
/** `a` then `b` (apply a first). */
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

/**
 * Glyph text this reader passes through unchanged: printable Latin, Latin-1 punctuation, general
 * punctuation and currency signs. pdf.js normalises (NFKC on some characters), reorders right to
 * left text and treats combining and format characters specially, so anything outside this set
 * is unsupported instead of reproduced.
 */
const PLAIN_GLYPH =
  /^[\u0021-\u007e\u00a1-\u00ac\u00ae-\u00b4\u00b6-\u00ff\u2013\u2014\u2018-\u201d\u2022\u20b9]+$/;

// Operators that only paint or set colours, never place text. Reading past them is safe.
const IGNORED = new Set(
  (
    'm l c v y h re S s f F f* B B* b b* n W W* gs rg RG g G k K cs CS sc SC scn SCN ' +
    'w J j M d ri i'
  ).split(' '),
);
const MAX_OPS = 2_000_000;

// Fast path for runs of drawing operators (borders, fills: most of a WeasyPrint page's bytes). One
// native regex proves that a run holds only numbers, simple names and operators from the list
// below, each separated by white space; only q, Q and cm change anything we track. A run that does
// not match goes through the full lexer, so this is an optimisation and never a different reading.
const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
const NAME = String.raw`\/[A-Za-z0-9._+-]*`;
const GFX_OP =
  'm|l|c|v|y|h|re|S|s|f|F|f\\*|B|B\\*|b|b\\*|n|W|W\\*|gs|rg|RG|g|G|k|K|cs|CS|sc|SC|scn|SCN|w|J|j|M|d|ri|i|q|Q|cm';
const GFX_RUN = new RegExp(
  `(?:[ \\t\\r\\n]+|(?:${NUM}|${NAME}|${GFX_OP})(?=[ \\t\\r\\n]|$))+`,
  'y',
);
const GFX_TOKEN = /[^ \t\r\n]+/g;
const latin1 = new TextDecoder('latin1');

/** pdf.js's own constants for deciding whether two glyphs belong to one text item. */
const SPACE_IN_FLOW_MIN = 0.102;
const SPACE_IN_FLOW_MAX = 0.6;
const NOT_A_SPACE = 0.03;
const NEGATIVE_SPACE_MAX = -0.2;
const LINE_FRACTION = 0.25;

interface Item {
  str: string[];
  totalWidth: number;
  width: number;
  height: number;
  transform: M;
  prevTransform: M;
  textAdvanceScale: number;
  fs: number;
}

/**
 * Runs the page's content stream and returns text items shaped like pdf.js's `getTextContent`:
 * the same grouping of glyphs into items, the same inserted and collapsed spaces, the same widths
 * (the T-16b oracle compares the resulting spans with unpdf's on every generated PDF). Only
 * upright, horizontal, single-font-size-per-item text is modelled. A construct that changes where
 * or whether text appears and is not modelled (Td, T*, Tc, Tw, Tz, Ts, Tr, ', ", form XObjects,
 * inline images, marked content, q/Q/cm inside BT, rotated or mirrored text, glyphs without a
 * plain Unicode value) is unsupported, never approximated.
 */
export function runContent(
  data: Uint8Array,
  fonts: ReadonlyMap<string, Type0Font>,
  isImageXObject: (name: string) => boolean,
  page: { width: number; height: number },
): RawTextItem[] {
  const lex = new Lexer(data, false);
  const out: RawTextItem[] = [];
  const stack: PdfValue[] = [];
  let ctm: M = I;
  const saved: Array<{ ctm: M; font: Type0Font | null; fontKey: string; size: number }> = [];
  let font: Type0Font | null = null;
  let fontKey = '';
  let size = 0;
  let tm: M = I;
  let inText = false;
  let ops = 0;
  let seenText = false;

  // pdf.js state for grouping glyphs into items
  let cur = null as Item | null;
  let last: [string, string] = [' ', ' '];
  let slot = 0;
  let ref = { size: 0, fontKey: '', fontName: '' }; // `ee` in pdf.js: the state at the last grouping change

  const resetLast = () => {
    last = [' ', ' '];
    slot = 0;
  };
  const saveLast = (ch: string): boolean => {
    const t = (slot + 1) % 2;
    const n = last[slot] !== ' ' && last[t] === ' ';
    last[slot] = ch;
    slot = t;
    return n;
  };
  const shouldAddSpace = () => last[slot] !== ' ' && last[(slot + 1) % 2] === ' ';
  const textTransform = (): M => mul(mul([size, 0, 0, size, 0, 0], tm), ctm);
  const advanceScale = () => Math.hypot(ctm[0], ctm[1]) * Math.hypot(tm[0], tm[1]);
  const flush = () => {
    if (!cur) return;
    cur.totalWidth += cur.width * cur.textAdvanceScale;
    out.push({
      str: cur.str.join(''),
      transform: cur.transform,
      width: Math.abs(cur.totalWidth),
      height: Math.abs(cur.height),
    });
    cur = null;
  };
  const eol = () => {
    resetLast();
    flush(); // pdf.js also records an empty item when none is open; it never becomes a span
  };
  /** Returns true when the gap was big enough to flush the item and push a whitespace item. */
  const addFakeSpaces = (gap: number, dir: number): boolean => {
    const c = cur as Item;
    if (dir * c.fs * SPACE_IN_FLOW_MIN <= gap && gap <= dir * c.fs * SPACE_IN_FLOW_MAX) {
      resetLast();
      c.str.push(' ');
      return false;
    }
    flush();
    resetLast();
    return true;
  };

  /** pdf.js `compareWithLastPosition`: false when the glyph lies off the page. */
  const compare = (adv: number): boolean => {
    const t = textTransform();
    const n = t[4];
    const r = t[5];
    if (n + adv < 0 || n > page.width || r < 0 || r > page.height) return false;
    if (!cur) return true;
    const i = cur.prevTransform[4];
    const a = cur.prevTransform[5];
    if (i === n && a === r) return true;
    const s = (n - i) / cur.textAdvanceScale;
    const l = r - a;
    const dir = Math.sign(cur.width || cur.totalWidth);
    if (s < dir * (cur.fs * NEGATIVE_SPACE_MAX)) {
      if (Math.abs(l) > 0.5 * cur.height) eol();
      else {
        resetLast();
        flush();
      }
      return true;
    }
    if (Math.abs(l) > cur.height) {
      eol();
      return true;
    }
    if (s <= dir * (cur.fs * NOT_A_SPACE)) resetLast();
    const c = cur;
    if (s <= dir * (c.fs * SPACE_IN_FLOW_MIN)) {
      if (shouldAddSpace()) {
        resetLast();
        flush();
      } else c.width += s;
    } else if (!addFakeSpaces(s, dir)) {
      if (c.str.length === 0) resetLast();
      else c.width += s;
    }
    if (cur && Math.abs(l) > c.height * LINE_FRACTION) flush();
    return true;
  };

  const move = (x: number) => {
    tm = mul([1, 0, 0, 1, x, 0], tm);
  };

  const build = (codes: number[], extra: number) => {
    const f = font as Type0Font;
    if (ref.size !== size || (ref.fontKey !== fontKey && ref.fontName !== f.name)) {
      flush();
      ref = { size, fontKey, fontName: f.name };
    }
    if (codes.length === 0) {
      if (extra) move(extra);
      return;
    }
    const a = 0.001 * size;
    for (let e = 0; e < codes.length; e++) {
      const code = codes[e] as number;
      const uni = f.toUnicode.get(code);
      if (uni === undefined) return unsupported('glyph without a Unicode mapping');
      // pdf.js treats every whitespace glyph alike: it moves the pen and only marks a word gap
      const spaceGlyph = uni === ' ' || uni === '\u00a0';
      if (!spaceGlyph && !PLAIN_GLYPH.test(uni))
        return unsupported('glyph text outside the plain set');
      let l = e + 1 === codes.length ? extra : 0;
      let u = f.width(code) * a;
      if (spaceGlyph) {
        l += u;
        move(l);
        saveLast(' ');
        continue;
      }
      if (!compare(u)) {
        move(u);
        continue;
      }
      if (!cur) {
        const t = textTransform();
        cur = {
          str: [],
          totalWidth: 0,
          width: 0,
          height: Math.hypot(t[2], t[3]),
          transform: t,
          prevTransform: t,
          textAdvanceScale: advanceScale(),
          fs: size,
        };
      }
      move(u);
      cur.width += u;
      if (u) cur.prevTransform = textTransform();
      if (saveLast(uni)) cur.str.push(' ');
      cur.str.push(uni);
      if (l) move(l);
      u = 0;
    }
  };

  const decode = (parts: Array<PdfString | number>) => {
    if (!inText || !font) return unsupported('text shown outside BT or without a font');
    const m = mul(tm, ctm);
    if (Math.abs(m[1]) > 1e-9 || Math.abs(m[2]) > 1e-9 || !(m[0] > 0) || !(m[3] > 0))
      return unsupported('rotated, mirrored or skewed text');
    seenText = true;
    let chunk: number[] = [];
    for (const p of parts) {
      if (typeof p === 'number') {
        if (p === 0) continue;
        build(chunk, (-p * size) / 1000);
        chunk = [];
      } else {
        if (p.bytes.length % 2) return unsupported('odd-length string for a two-byte font');
        for (let i = 0; i < p.bytes.length; i += 2)
          chunk.push(((p.bytes[i] as number) << 8) | (p.bytes[i + 1] as number));
      }
    }
    if (chunk.length > 0) build(chunk, 0);
  };

  let text: string | null = null;
  /** Reads a run of drawing operators in one go. False when the next token is not one. */
  const fastGraphics = (): boolean => {
    text ??= latin1.decode(data);
    const start = lex.pos;
    GFX_RUN.lastIndex = start;
    const m = GFX_RUN.exec(text);
    if (!m) return false;
    const run = m[0];
    let operands: number[] = [];
    let consumed = 0; // up to the end of the last operator: operands left over belong to the next one
    let count = 0;
    GFX_TOKEN.lastIndex = 0;
    for (let t = GFX_TOKEN.exec(run); t; t = GFX_TOKEN.exec(run)) {
      const tok = t[0];
      const c = tok.charCodeAt(0);
      if (c === 0x2f || c === 0x2d || c === 0x2e || (c >= 0x30 && c <= 0x39)) {
        operands.push(c === 0x2f ? Number.NaN : Number(tok));
        continue;
      }
      if (tok === 'q') {
        saved.push({ ctm, font, fontKey, size });
        if (saved.length > 256) return unsupported('graphics state nesting');
      } else if (tok === 'Q') {
        const sv = saved.pop();
        if (!sv) return unsupported('unbalanced Q');
        ({ ctm, font, fontKey, size } = sv);
      } else if (tok === 'cm') {
        if (seenText) return unsupported('cm inside or after text');
        if (operands.length !== 6 || operands.some(Number.isNaN))
          return unsupported('operands of cm');
        ctm = mul(operands as M, ctm);
      }
      operands = [];
      consumed = GFX_TOKEN.lastIndex;
      count++;
    }
    if (consumed === 0) return false;
    ops += count;
    if (ops > MAX_OPS) return unsupported('content stream too long');
    lex.pos = start + consumed;
    return true;
  };

  while (!lex.eof()) {
    if (++ops > MAX_OPS) return unsupported('content stream too long');
    if (!inText && stack.length === 0 && fastGraphics()) continue;
    const v = lex.value();
    if (!(v instanceof Keyword)) {
      stack.push(v);
      if (stack.length > 4096) return unsupported('operand stack overflow');
      continue;
    }
    const op = v.v;
    const nums = (n: number): number[] => {
      const a = stack.splice(-n, n);
      if (a.length !== n || a.some((x) => typeof x !== 'number'))
        return unsupported(`operands of ${op}`);
      return a as number[];
    };
    switch (op) {
      case 'q':
        if (inText) return unsupported('q inside BT');
        saved.push({ ctm, font, fontKey, size });
        if (saved.length > 256) return unsupported('graphics state nesting');
        break;
      case 'Q': {
        if (inText) return unsupported('Q inside BT');
        const s = saved.pop();
        if (!s) return unsupported('unbalanced Q');
        ({ ctm, font, fontKey, size } = s);
        break;
      }
      case 'cm':
        if (inText || seenText) return unsupported('cm inside or after text');
        ctm = mul(nums(6) as M, ctm);
        break;
      case 'BT':
        if (inText) return unsupported('nested BT');
        inText = true;
        tm = I;
        break;
      case 'ET':
        inText = false;
        break;
      case 'Tm': {
        if (!inText) return unsupported('Tm outside BT');
        const before = cur ? advanceScale() : 0;
        tm = nums(6) as M;
        // pdf.js `updateAdvanceScale`: bank the width so far when the scale changes
        if (cur && advanceScale() !== before) {
          cur.totalWidth += cur.width * cur.textAdvanceScale;
          cur.width = 0;
          cur.textAdvanceScale = advanceScale();
        }
        break;
      }
      case 'Tf': {
        const [name, sz] = stack.splice(-2, 2);
        if (!(name instanceof Name) || typeof sz !== 'number' || !(sz > 0))
          return unsupported('operands of Tf');
        const fnt = fonts.get(name.v);
        if (!fnt) return unsupported(`font ${name.v} is not usable`);
        font = fnt;
        fontKey = name.v;
        size = sz;
        break;
      }
      case 'TJ': {
        const arr = stack.pop();
        if (!Array.isArray(arr)) return unsupported('operand of TJ');
        const parts: Array<PdfString | number> = [];
        for (const e of arr) {
          if (e instanceof PdfString || typeof e === 'number') parts.push(e);
          else return unsupported('a non-string, non-number in TJ');
        }
        decode(parts);
        break;
      }
      case 'Tj': {
        const s = stack.pop();
        if (!(s instanceof PdfString)) return unsupported('operand of Tj');
        decode([s]);
        break;
      }
      case 'Do': {
        const n = stack.pop();
        if (!(n instanceof Name) || !isImageXObject(n.v)) return unsupported('Do of a non-image');
        flush();
        break;
      }
      default:
        if (!IGNORED.has(op)) return unsupported(`operator ${op}`);
    }
    // Operands never outlive their operator.
    stack.length = 0;
  }
  if (saved.length > 0 || inText) return unsupported('unbalanced q or BT at the end of the stream');
  flush();
  return out;
}
