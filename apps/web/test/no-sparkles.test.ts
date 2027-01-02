// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * No "AI magic" glyphs. The product is a rules engine with a model on the side; sparkle icons say
 * the opposite. Sample actions use Play, Ask uses the Concord orb, waiting states use Clock.
 */
const BANNED = /\b(Sparkle|Sparkles|WandSparkles|Wand|Wand2|Stars|Star|SparklesIcon|Magic\w*)\b/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'node_modules' || n === 'build' || n === 'fixtures') return [];
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe('icons', () => {
  const files = [
    ...walk(new URL('../app', import.meta.url).pathname),
    ...walk(new URL('../scripts', import.meta.url).pathname),
  ];

  it('finds source files to check', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('imports no Sparkles-family icon from lucide-react', () => {
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'lucide-react'/g)) {
        const names = (m[1] ?? '').split(',').map((x) => x.trim().split(/\s+as\s+/)[0] ?? '');
        for (const n of names) if (BANNED.test(n)) bad.push(`${f}: ${n}`);
      }
      if (/lucide-react\/icons\/(sparkle|wand|stars?)\b/i.test(src)) bad.push(`${f}: deep import`);
    }
    expect(bad).toEqual([]);
  });
});
