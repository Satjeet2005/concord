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

/**
 * Wraps a D1 so the `meta.rows_written` of every write it runs is added up: what Cloudflare counts
 * against the free plan's 100,000 rows a day (a table row and each index entry count separately).
 */
export function meterWrites(d1: D1Database): { d1: D1Database; rowsWritten: () => number } {
  let total = 0;
  const natives = new WeakMap<object, D1PreparedStatement>();
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const proxy: D1PreparedStatement = new Proxy(stmt, {
      get(target, prop) {
        const v = Reflect.get(target, prop, target);
        if (prop === 'bind') {
          return (...a: unknown[]) =>
            wrap((v as (...x: unknown[]) => D1PreparedStatement).apply(target, a));
        }
        if (prop === 'run' || prop === 'all') {
          return async (...a: unknown[]) => {
            const r = (await (v as (...x: unknown[]) => Promise<D1Result>).apply(
              target,
              a,
            )) as D1Result;
            total += r.meta?.rows_written ?? 0;
            return r;
          };
        }
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    natives.set(proxy, stmt);
    return proxy;
  };
  const metered = new Proxy(d1, {
    get(target, prop) {
      if (prop === 'prepare') return (q: string) => wrap(target.prepare(q));
      if (prop === 'batch') {
        return async (stmts: D1PreparedStatement[]) => {
          const rs = await target.batch(stmts.map((s) => natives.get(s) ?? s));
          for (const r of rs) total += r.meta?.rows_written ?? 0;
          return rs;
        };
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { d1: metered, rowsWritten: () => total };
}
