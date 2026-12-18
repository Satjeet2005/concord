import { Keyword, Lexer, PdfString, type PdfValue, unsupported } from './pdf-syntax';

/**
 * A ToUnicode CMap for a two-byte font (Identity-H): code to text. Only the shapes WeasyPrint and
 * other common writers emit are read (`bfchar`, `bfrange` with a start string or an array, and one
 * codespace range <0000> <ffff>); anything else is unsupported.
 */
export function parseToUnicode(data: Uint8Array): Map<number, string> {
  const lex = new Lexer(data, false);
  const map = new Map<number, string>();
  const stack: PdfValue[] = [];
  let guard = 0;
  while (!lex.eof()) {
    if (++guard > 400_000) return unsupported('CMap too large');
    // `[ ... ]` and `<< ... >>` inside a CMap are read as values by the lexer.
    let v: PdfValue;
    try {
      v = lex.value();
    } catch {
      return unsupported('unreadable CMap');
    }
    if (!(v instanceof Keyword)) {
      stack.push(v);
      if (stack.length > 100_000) return unsupported('CMap too large');
      continue;
    }
    if (v.v === 'endcodespacerange') {
      const [lo, hi, ...rest] = stack.splice(0);
      if (rest.length || !isCode(lo, 0) || !isCode(hi, 0xffff))
        return unsupported('CMap codespace is not <0000> <ffff>');
    } else if (v.v === 'endbfchar') {
      const items = stack.splice(0);
      if (items.length % 2) return unsupported('odd bfchar');
      for (let i = 0; i < items.length; i += 2) map.set(code(items[i]), text(items[i + 1]));
    } else if (v.v === 'endbfrange') {
      const items = stack.splice(0);
      if (items.length % 3) return unsupported('bfrange not in threes');
      for (let i = 0; i < items.length; i += 3) {
        const lo = code(items[i]);
        const hi = code(items[i + 1]);
        const dst = items[i + 2];
        if (hi < lo || hi - lo > 0xffff) return unsupported('bad bfrange');
        if (Array.isArray(dst)) {
          if (dst.length !== hi - lo + 1) return unsupported('bfrange array length');
          dst.forEach((d, k) => {
            map.set(lo + k, text(d));
          });
        } else {
          const base = text(dst);
          const last = base.codePointAt(base.length - 1) ?? 0;
          // the last UTF-16 unit counts up; a carry out of it is not handled
          if (base.length === 0 || (last & 0xff) + (hi - lo) > 0xff)
            return unsupported('bfrange crosses a byte boundary');
          for (let c = lo; c <= hi; c++)
            map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)));
        }
      }
    } else if (v.v === 'begincodespacerange' || v.v === 'beginbfchar' || v.v === 'beginbfrange') {
      stack.length = 0;
    } else if (/^begin(cid|notdef)/.test(v.v)) {
      return unsupported(`CMap section ${v.v}`);
    } else {
      stack.length = 0; // def, begincmap, findresource, dict, ... : nothing we need
    }
  }
  return map;
}

function isCode(v: PdfValue | undefined, want: number): boolean {
  return (
    v instanceof PdfString &&
    v.bytes.length === 2 &&
    (((v.bytes[0] as number) << 8) | (v.bytes[1] as number)) === want
  );
}

function code(v: PdfValue | undefined): number {
  if (!(v instanceof PdfString) || v.bytes.length !== 2)
    return unsupported('CMap code is not two bytes');
  return ((v.bytes[0] as number) << 8) | (v.bytes[1] as number);
}

/** UTF-16BE bytes to a string. */
function text(v: PdfValue | undefined): string {
  if (!(v instanceof PdfString) || v.bytes.length === 0 || v.bytes.length % 2)
    return unsupported('CMap target is not UTF-16');
  let s = '';
  for (let i = 0; i < v.bytes.length; i += 2)
    s += String.fromCharCode(((v.bytes[i] as number) << 8) | (v.bytes[i + 1] as number));
  return s;
}
