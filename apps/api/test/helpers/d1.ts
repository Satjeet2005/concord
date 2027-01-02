import { drizzle } from 'drizzle-orm/d1';
import { getPlatformProxy } from 'wrangler';
import * as schema from '../../src/db/schema';

const files = import.meta.glob('../../migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** SQL statements of the committed migrations (all of them, or those whose file name passes `keep`), in order. drizzle-kit separates them with a marker. */
export function migrationStatements(keep: (file: string) => boolean = () => true): string[] {
  return Object.keys(files)
    .sort()
    .filter((f) => keep(f.split('/').pop() ?? f))
    .flatMap((f) => (files[f] ?? '').split('--> statement-breakpoint'))
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * A fresh local D1 (miniflare, in memory) with every committed migration applied.
 * Takes a few seconds to start, so open one per test file in `beforeAll`.
 */
export async function openDb(opts: { migrations?: (file: string) => boolean } = {}) {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'apps/api/wrangler.jsonc',
    persist: false,
    // The config also lists AI and Vectorize, which only exist remotely. Tests must never reach
    // Cloudflare, and CI has no login, so leave remote bindings off.
    remoteBindings: false,
  });
  const d1 = proxy.env.DB;
  await d1.batch(migrationStatements(opts.migrations).map((s) => d1.prepare(s)));
  return { d1, db: drizzle(d1, { schema }), dispose: () => proxy.dispose() };
}
