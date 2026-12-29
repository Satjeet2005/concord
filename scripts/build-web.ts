/**
 * Builds the web app and writes the cache rules the API Worker serves it with (T-27). Run before
 * every Worker deploy (`pnpm deploy:staging` does), and in CI before `pnpm check`.
 *
 *   hashed files under /assets/ never change     -> one year, immutable
 *   everything else (index.html, any deep link)   -> revalidate every time, so a deploy shows at once
 *
 * Cloudflare serves an unknown path as index.html (single-page-application fallback), so the
 * no-cache rule has to match every path, and `!` removes it again for the hashed files.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const out = join(root, 'apps/web/build/client');

execFileSync('pnpm', ['--filter', '@concord/web', 'build'], { cwd: root, stdio: 'inherit' });
if (!existsSync(join(out, 'index.html'))) {
  console.error(`the web build left no index.html in ${out}`);
  process.exit(1);
}
writeFileSync(
  join(out, '_headers'),
  `/*
  Cache-Control: no-cache
/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`,
);
console.log(`built ${out}`);
