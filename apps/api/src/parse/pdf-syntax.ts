/**
 * A small PDF syntax reader for the custom extractor (T-16b). It reads only what it understands and
 * throws `UnsupportedPdfError` for everything else: the extractor is fail-closed (decision 0024),
 * so a construct this file does not handle is never guessed at.
 */
import { UnsupportedPdfError } from './extractor';

export { UnsupportedPdfError };

export function unsupported(why: string): never {
  throw new UnsupportedPdfError(why);
}

export class Name {
  constructor(readonly v: string) {}
}
export class Ref {
  constructor(readonly num: number) {}
}
/** A literal or hex string, as raw bytes. */
export class PdfString {
  constructor(readonly bytes: Uint8Array) {}
}
/** A keyword: an operator in a content stream, or `obj`, `endobj`, `stream` in a file. */
export class Keyword {
  constructor(readonly v: string) {}
}
export type Dict = { [key: string]: PdfValue };
export type PdfValue =
  number | boolean | null | Name | Ref | PdfString | Keyword | PdfValue[] | Dict;

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);
const isRegular = (c: number): boolean => !WS.has(c) && !DELIM.has(c);
const hexVal = (c: number): number =>
  c >= 0x30 && c <= 0x39
    ? c - 0x30
    : c >= 0x41 && c <= 0x46
      ? c - 0x37
      : c >= 0x61 && c <= 0x66
        ? c - 0x57
        : -1;

const MAX_DEPTH = 32;
const MAX_ITEMS = 100_000;

export class Lexer {
  pos = 0;
  constructor(readonly b: Uint8Array) {}

  skipSpace(): void {
    const b = this.b;
    for (;;) {
      const c = b[this.pos];
      if (c === undefined) return;
      if (WS.has(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else return;
    }
  }

  eof(): boolean {
    this.skipSpace();
    return this.pos >= this.b.length;
  }

  /** The next value; `]`, `>>` and stray delimiters are errors here (the callers handle closers). */
  value(depth = 0): PdfValue {
    if (depth > MAX_DEPTH) return unsupported('nesting too deep');
    this.skipSpace();
    const b = this.b;
    const c = b[this.pos];
    if (c === undefined) return unsupported('unexpected end');
    if (c === 0x2f) return this.name();
    if (c === 0x28) return this.literal();
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2;
        return this.dict(depth);
      }
      return this.hex();
    }
    if (c === 0x5b) {
      this.pos++;
      const arr: PdfValue[] = [];
      for (;;) {
        this.skipSpace();
        if (b[this.pos] === 0x5d) {
          this.pos++;
          return arr;
        }
        if (this.pos >= b.length || arr.length > MAX_ITEMS) return unsupported('bad array');
        arr.push(this.value(depth + 1));
      }
    }
    if (c === 0x29 || c === 0x3e || c === 0x5d || c === 0x7b || c === 0x7d)
      return unsupported('stray delimiter');
    return this.word();
  }

  private dict(depth: number): Dict {
    const d: Dict = Object.create(null);
    const b = this.b;
    for (;;) {
      this.skipSpace();
      if (b[this.pos] === 0x3e && b[this.pos + 1] === 0x3e) {
        this.pos += 2;
        return d;
      }
      if (this.pos >= b.length) return unsupported('unterminated dictionary');
      const k = this.value(depth + 1);
      if (!(k instanceof Name)) return unsupported('dictionary key is not a name');
      const v = this.value(depth + 1);
      if (k.v in d) return unsupported(`duplicate key /${k.v}`);
      d[k.v] = v;
    }
  }

  private name(): Name {
    const b = this.b;
    this.pos++;
    let s = '';
    while (this.pos < b.length && isRegular(b[this.pos] as number)) {
      let c = b[this.pos++] as number;
      if (c === 0x23) {
        const h1 = hexVal(b[this.pos] ?? -1);
        const h2 = hexVal(b[this.pos + 1] ?? -1);
        if (h1 < 0 || h2 < 0) return unsupported('bad #-escape in a name');
        c = h1 * 16 + h2;
        this.pos += 2;
      }
      s += String.fromCharCode(c);
    }
    return new Name(s);
  }

  private hex(): PdfString {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let hi = -1;
    for (;;) {
      const c = b[this.pos++];
      if (c === undefined) return unsupported('unterminated hex string');
      if (c === 0x3e) break;
      if (WS.has(c)) continue;
      const h = hexVal(c);
      if (h < 0) return unsupported('bad hex digit');
      if (hi < 0) hi = h;
      else {
        out.push(hi * 16 + h);
        hi = -1;
      }
    }
    if (hi >= 0) out.push(hi * 16);
    return new PdfString(Uint8Array.from(out));
  }

  private literal(): PdfString {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    for (;;) {
      const c = b[this.pos++];
      if (c === undefined) return unsupported('unterminated string');
      if (c === 0x5c) {
        const n = b[this.pos++];
        if (n === undefined) return unsupported('unterminated string');
        if (n >= 0x30 && n <= 0x37) {
          let v = n - 0x30;
          for (let i = 0; i < 2; i++) {
            const d = b[this.pos];
            if (d !== undefined && d >= 0x30 && d <= 0x37) {
              v = v * 8 + d - 0x30;
              this.pos++;
            } else break;
          }
          out.push(v & 255);
        } else if (n === 0x6e) out.push(10);
        else if (n === 0x72) out.push(13);
        else if (n === 0x74) out.push(9);
        else if (n === 0x62) out.push(8);
        else if (n === 0x66) out.push(12);
        else if (n === 13) {
          if (b[this.pos] === 10) this.pos++;
        } else if (n === 10) {
          // line continuation
        } else out.push(n);
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        if (--depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return new PdfString(Uint8Array.from(out));
  }

  /** A number, `true`, `false`, `null`, `N G R` (a reference) or a keyword. */
  private word(): PdfValue {
    const b = this.b;
    const start = this.pos;
    while (this.pos < b.length && isRegular(b[this.pos] as number)) this.pos++;
    const w = ascii(b, start, this.pos);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const n = Number(w);
      if (/^\d+$/.test(w)) {
        // `N G R`: look ahead without consuming on a miss.
        const save = this.pos;
        this.skipSpace();
        const gStart = this.pos;
        while (
          this.pos < b.length &&
          (b[this.pos] as number) >= 0x30 &&
          (b[this.pos] as number) <= 0x39
        )
          this.pos++;
        if (this.pos > gStart && WS.has(b[this.pos] ?? -1)) {
          this.skipSpace();
          if (b[this.pos] === 0x52 && !isRegular(b[this.pos + 1] ?? 0x20)) {
            this.pos++;
            return new Ref(n);
          }
        }
        this.pos = save;
      }
      return n;
    }
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    if (w === '') return unsupported('unexpected byte');
    return new Keyword(w);
  }
}

export function ascii(b: Uint8Array, from: number, to: number): string {
  let s = '';
  for (let i = from; i < to; i++) s += String.fromCharCode(b[i] as number);
  return s;
}

export const isDict = (v: unknown): v is Dict =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  !(v instanceof Name) &&
  !(v instanceof Ref) &&
  !(v instanceof PdfString) &&
  !(v instanceof Keyword) &&
  Object.getPrototypeOf(v) === null;
