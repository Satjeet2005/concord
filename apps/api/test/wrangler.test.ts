import { describe, expect, it } from 'vitest';
import wranglerRaw from '../wrangler.jsonc?raw';

// wrangler.jsonc allows comments; strip full-line and trailing // comments before parsing.
type Named = Record<string, string>;
type Migration = { new_sqlite_classes?: string[]; new_classes?: string[] };
interface Scope {
  d1_databases?: Named[];
  r2_buckets?: Named[];
  kv_namespaces?: Named[];
  vectorize?: Named[];
  ai?: Named;
  workflows?: Named[];
  durable_objects?: { bindings?: Named[] };
  ratelimits?: Named[];
  vars?: Record<string, unknown>;
  migrations?: Migration[];
}
interface Config extends Scope {
  env: { staging: Scope; production: Scope };
}

function loadJsonc(): Config {
  const stripped = wranglerRaw
    .split('\n')
    .map((l) => l.replace(/^\s*\/\/.*$/, ''))
    .join('\n');
  return JSON.parse(stripped);
}

const names = (xs: Named[] | undefined, key: string) => (xs ?? []).map((x) => x[key]);

describe('wrangler.jsonc', () => {
  const cfg = loadJsonc();
  const scopes: Array<[string, Scope]> = [
    ['default', cfg],
    ['staging', cfg.env.staging],
    ['production', cfg.env.production],
  ];

  it.each(scopes)('%s declares every binding the PRD lists', (_name, s) => {
    expect(names(s.d1_databases, 'binding')).toEqual(['DB']);
    expect(names(s.r2_buckets, 'binding')).toEqual(['FILES']);
    expect(names(s.kv_namespaces, 'binding')).toEqual(['CONFIG']);
    expect(names(s.vectorize, 'binding')).toEqual(['POLICY_INDEX']);
    expect(s.ai?.binding).toBe('AI');
    expect(names(s.workflows, 'binding')).toEqual(['RECONCILE']);
    expect(names(s.durable_objects?.bindings, 'name')).toEqual(['BATCH_AGENT']);
    expect(names(s.ratelimits, 'name')).toEqual(['RATE_LIMITER']);
    expect(s.vars?.AI_GATEWAY_ID).toBeTypeOf('string');
  });

  it.each(scopes)('%s uses a SQLite-backed Durable Object (Workers Free requires it)', (_n, s) => {
    const m = s.migrations ?? [];
    expect(m.flatMap((x) => x.new_sqlite_classes ?? [])).toContain('BatchAgent');
    expect(m.flatMap((x) => x.new_classes ?? [])).toEqual([]);
  });

  it('staging and production never share a D1 database or R2 bucket', () => {
    const stg = cfg.env.staging;
    const prod = cfg.env.production;
    expect(stg.d1_databases?.[0]?.database_name).not.toBe(prod.d1_databases?.[0]?.database_name);
    expect(stg.r2_buckets?.[0]?.bucket_name).not.toBe(prod.r2_buckets?.[0]?.bucket_name);
  });

  it('still holds placeholder ids only, no real resource ids', () => {
    const text = JSON.stringify(cfg);
    const ids = [...text.matchAll(/"(?:database_id|id)":"([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(id).toMatch(/^REPLACE_WITH_/);
  });
});
