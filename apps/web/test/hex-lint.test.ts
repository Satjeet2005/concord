// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../app', import.meta.url).pathname;
const THEME = join(ROOT, 'styles', 'app.css');
const HEX = /#[0-9a-fA-F]{6}\b/g;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Returns "file:line: match" for every 6-digit hex colour in a source file outside the theme. */
function findHex(files: string[], theme = THEME): string[] {
  const hits: string[] = [];
  for (const f of files) {
    if (f === theme || !/\.(tsx?|css)$/.test(f)) continue;
    readFileSync(f, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        for (const m of line.matchAll(HEX)) hits.push(`${relative(ROOT, f)}:${i + 1}: ${m[0]}`);
      });
  }
  return hits;
}

describe('hex lint', () => {
  it('finds no hex colours outside the theme file', () => {
    expect(findHex(walk(ROOT))).toEqual([]);
  });

  it('reports a hex colour hidden in a component file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hexlint-'));
    const f = join(dir, 'Bad.tsx');
    writeFileSync(f, 'export const A = () => <p className="text-[#6B6F76]" />;\n');
    expect(findHex([f])).toHaveLength(1);
  });

  it('the pattern catches an arbitrary-value class', () => {
    expect('<p className="text-[#6B6F76]" />'.match(HEX)).toEqual(['#6B6F76']);
  });
});
