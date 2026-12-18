import { describe, expect, it } from 'vitest';
import { cleanFilename } from '../src/routes/batches';

describe('cleanFilename', () => {
  it.each([
    ['inv one.pdf', 'inv one.pdf'],
    ['a/b/c.pdf', 'c.pdf'],
    ['..\\..\\x.pdf', 'x.pdf'],
    ['bad\u0000na\nme.pdf', 'badname.pdf'],
    ['%E0%A4%AC.pdf', 'ब.pdf'],
    ['100%.pdf', '100%.pdf'],
    ['   ', 'upload.pdf'],
    ['', 'upload.pdf'],
    [undefined, 'upload.pdf'],
  ])('%j -> %j', (raw, want) => expect(cleanFilename(raw)).toBe(want));
  it('caps the length at 200', () =>
    expect(cleanFilename(`${'x'.repeat(300)}.pdf`).length).toBe(200));
});
