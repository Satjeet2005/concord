// Run with `pnpm --filter @concord/web test:build` (vitest.build.config.ts); not part of `pnpm check`.
// Before merging anything into `ui`, and in CI as its own step. .tsx also keeps the root `vitest run` off it.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import landing from '../app/features/landing/landing-stats.json';
import fixtures from './fixtures/dev.json';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('production build', () => {
  it('contains no fixture data and no fixture module', () => {
    rmSync('build', { recursive: true, force: true });
    execFileSync('npx', ['react-router', 'build'], {
      env: { ...process.env, NODE_ENV: 'production', VITE_USE_API: '' },
      stdio: 'pipe',
    });
    const files = walk('build/client').filter((f) => /\.(js|css|html|json)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const text = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(text).not.toContain('CONCORD_FIXTURE_DATA');
    // The dev-only PDF route and the generator citations stay out too.
    expect(text).not.toContain('__dev/pdf');
    expect(text).not.toMatch(/"pdf":"c_\d+\//);
    expect(walk('build/client').filter((f) => f.endsWith('.pdf'))).toEqual([]);
    expect(files.some((f) => /getDocumentProxy|pdfjs/i.test(readFileSync(f, 'utf8')))).toBe(true); // the viewer itself ships
    const vendors = [
      ...new Set(fixtures.invoices.map((i) => i.item.vendorName).filter(Boolean)),
    ] as string[];
    expect(vendors.length).toBeGreaterThan(5);
    // The landing page's trace card shows one real sample supplier, on purpose (U-13).
    for (const v of vendors.filter((v) => v !== landing.trace.supplier))
      expect(text, `vendor "${v}" leaked into the bundle`).not.toContain(v);
  }, 180_000);
});
