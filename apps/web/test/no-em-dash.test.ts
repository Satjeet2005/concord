// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('copy', () => {
  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|json)$/.test(n) ? [p] : [];
    });
  }
  it('has no spaced em dash in user-facing copy under app/', () => {
    const root = new URL('../app', import.meta.url).pathname;
    const bad: string[] = [];
    for (const f of walk(root)) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          // Comments are for developers; a lone "—" is an empty-cell placeholder, not prose.
          const code = /^\s*(\/\/|\*|\/\*)/.test(line) ? '' : line.replace(/\s\/\/.*$/, '');
          if (/ — | —$|^\s*— /.test(code)) bad.push(`${f}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(bad).toEqual([]);
  });
});
