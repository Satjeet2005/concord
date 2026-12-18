import {
  type Dict,
  isDict,
  Keyword,
  Lexer,
  Name,
  type PdfValue,
  Ref,
  unsupported,
} from './pdf-syntax';

/** Decompressed bytes allowed for the whole file: a zip bomb is "unsupported", not a crash. */
export const MAX_INFLATED_BYTES = 16 * 1024 * 1024;

export class PdfStream {
  constructor(
    readonly dict: Dict,
    readonly raw: Uint8Array,
  ) {}
}
const isStream = (v: unknown): v is PdfStream => v instanceof PdfStream;

/** zlib ("FlateDecode") through the platform's DecompressionStream, with an output cap. */
export async function inflate(data: Uint8Array, budget: { left: number }): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const write = writer.write(data).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      budget.left -= value.length;
      if (budget.left < 0) return unsupported('decompressed size over the limit');
      chunks.push(value);
    }
    await write;
  } catch (e) {
    if (e instanceof Error && e.name === 'UnsupportedPdfError') throw e;
    return unsupported('invalid compressed stream');
  } finally {
    reader.cancel().catch(() => undefined);
    write.catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const OBJ = /(\d+)[ \t\r\n]+(\d+)[ \t\r\n]+obj\b/g;

/**
 * Every object of the file, keyed by number. Reading is by sequential scan (streams are skipped by
 * their direct /Length), so an incremental update, an encrypted file or a repeated object number is
 * unsupported instead of resolved: there is no way to be sure which copy a reader would use.
 */
export class PdfFile {
  private objects = new Map<number, PdfValue | PdfStream>();
  private inflated = { left: MAX_INFLATED_BYTES };
  trailer: Dict = Object.create(null);

  private constructor(readonly bytes: Uint8Array) {}

  static async open(bytes: Uint8Array): Promise<PdfFile> {
    const f = new PdfFile(bytes);
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46))
      return unsupported('not a PDF header');
    f.scan();
    await f.expandObjectStreams();
    f.checkTrailer();
    return f;
  }

  private add(num: number, v: PdfValue | PdfStream): void {
    if (this.objects.has(num)) unsupported(`object ${num} defined twice`);
    this.objects.set(num, v);
  }

  private scan(): void {
    const text = latin1(this.bytes);
    OBJ.lastIndex = 0;
    let from = 0;
    for (;;) {
      OBJ.lastIndex = from;
      const m = OBJ.exec(text);
      if (!m) break;
      if (m[2] !== '0') unsupported('object with a generation number');
      const lex = new Lexer(this.bytes);
      lex.pos = m.index + m[0].length;
      const v = lex.value();
      lex.skipSpace();
      const next = lex.value();
      let end: number;
      if (next instanceof Keyword && next.v === 'stream') {
        if (!isDict(v)) unsupported('stream without a dictionary');
        let p = lex.pos;
        if (this.bytes[p] === 13) p++;
        if (this.bytes[p] !== 10) unsupported('stream keyword not followed by a newline');
        p++;
        const len = v.Length;
        if (typeof len !== 'number' || !Number.isInteger(len) || len < 0)
          unsupported('stream length is not a direct integer');
        if (p + len > this.bytes.length) unsupported('stream runs past the end');
        this.add(Number(m[1]), new PdfStream(v, this.bytes.subarray(p, p + len)));
        const tail = new Lexer(this.bytes);
        tail.pos = p + len;
        const es = tail.value();
        const eo = tail.value();
        if (
          !(
            es instanceof Keyword &&
            es.v === 'endstream' &&
            eo instanceof Keyword &&
            eo.v === 'endobj'
          )
        )
          unsupported('stream length does not match');
        end = tail.pos;
      } else if (next instanceof Keyword && next.v === 'endobj') {
        this.add(Number(m[1]), v);
        end = lex.pos;
      } else unsupported('object not closed');
      from = end;
    }
    // trailer dictionaries (classic xref files); an XRef stream carries it in its own dictionary
    const t = text.indexOf('trailer');
    if (t >= 0) {
      if (text.indexOf('trailer', t + 1) >= 0) unsupported('more than one trailer');
      const lex = new Lexer(this.bytes);
      lex.pos = t + 7;
      const d = lex.value();
      if (!isDict(d)) unsupported('bad trailer');
      this.trailer = d;
    }
  }

  private async expandObjectStreams(): Promise<void> {
    const streams: Array<[number, PdfStream]> = [];
    for (const [n, o] of this.objects) {
      if (isStream(o) && o.dict.Type instanceof Name && o.dict.Type.v === 'ObjStm')
        streams.push([n, o]);
    }
    for (const [, s] of streams) {
      const { N, First, Extends } = s.dict;
      if (Extends !== undefined) return unsupported('object stream extends another');
      if (typeof N !== 'number' || typeof First !== 'number')
        return unsupported('bad object stream');
      const data = await this.decode(s);
      const head = new Lexer(data, false);
      const entries: Array<[number, number]> = [];
      for (let i = 0; i < N; i++) {
        const num = head.value();
        const off = head.value();
        if (typeof num !== 'number' || typeof off !== 'number')
          return unsupported('bad object stream header');
        entries.push([num, off]);
      }
      for (const [num, off] of entries) {
        const lex = new Lexer(data);
        lex.pos = First + off;
        const v = lex.value();
        this.add(num, v);
      }
    }
  }

  private checkTrailer(): void {
    for (const o of this.objects.values()) {
      if (isStream(o) && o.dict.Type instanceof Name && o.dict.Type.v === 'XRef') {
        if (Object.keys(this.trailer).length > 0) unsupported('xref stream and trailer');
        this.trailer = o.dict;
      }
    }
    if (this.trailer.Encrypt !== undefined) unsupported('encrypted');
    if (this.trailer.Prev !== undefined) unsupported('incremental update');
    if (!(this.trailer.Root instanceof Ref)) unsupported('no document root');
  }

  /** Follow references until a value (a Ref to nothing is unsupported). */
  get(v: PdfValue | PdfStream | undefined): PdfValue | PdfStream {
    let cur: PdfValue | PdfStream | undefined = v;
    for (let i = 0; i < 16 && cur instanceof Ref; i++) {
      cur = this.objects.get(cur.num);
      if (cur === undefined) return unsupported('missing object');
    }
    if (cur instanceof Ref) return unsupported('reference chain too long');
    return cur === undefined ? null : cur;
  }

  dict(v: PdfValue | PdfStream | undefined, what: string): Dict {
    const g = this.get(v);
    if (isStream(g)) return g.dict;
    if (!isDict(g)) return unsupported(`${what} is not a dictionary`);
    return g;
  }

  stream(v: PdfValue | PdfStream | undefined, what: string): PdfStream {
    const g = this.get(v);
    if (!isStream(g)) return unsupported(`${what} is not a stream`);
    return g;
  }

  isStreamObject(v: PdfValue | PdfStream | undefined): boolean {
    return isStream(this.get(v));
  }

  /** The decoded bytes: no filter, or exactly FlateDecode without parameters. */
  async decode(s: PdfStream): Promise<Uint8Array> {
    const f = this.get(s.dict.Filter);
    const filters = f === null ? [] : Array.isArray(f) ? f.map((x) => this.get(x)) : [f];
    if (s.dict.DecodeParms !== undefined || s.dict.DP !== undefined)
      return unsupported('stream with decode parameters');
    if (s.dict.F !== undefined) return unsupported('external stream');
    if (filters.length === 0) return s.raw;
    const only = filters[0];
    if (filters.length !== 1 || !(only instanceof Name) || only.v !== 'FlateDecode')
      return unsupported('stream filter other than FlateDecode');
    return inflate(s.raw, this.inflated);
  }
}

/** One UTF-16 unit per byte, so a string index is a byte index (the scan only looks for ASCII). */
const latin1Decoder = new TextDecoder('latin1');
const latin1 = (b: Uint8Array): string => latin1Decoder.decode(b);
