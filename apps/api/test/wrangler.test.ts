import { describe, expect, it } from 'vitest';
import wranglerRaw from '../wrangler.jsonc?raw';

type Named = Record<string, string>;
type Migration = { new_sqlite_classes?: string[]; new_classes?: string[] };
interface Scope {
  d1_databases?: Named[];
  kv_namespaces?: Named[];
  vectorize?: Named[];
  ai?: Named;
  workflows?: Named[];
  durable_objects?: { bindings?: Named[] };
  ratelimits?: Named[];
  vars?: Record<string, unknown>;
  migrations?: Migration[];
  r2_buckets?: unknown;
  workers_dev?: boolean;
  preview_urls?: boolean;
}
interface Config extends Scope {
  env: { staging: Scope; production: Scope };
}

// wrangler.jsonc allows comments; strip full-line // comments before parsing.
function loadJsonc(): Config {
  const stripped = wranglerRaw
    .split('\n')
    .map((l) => l.replace(/^\s*\/\/.*$/, ''))
    .join('\n');
  return JSON.parse(stripped);
}

/** Every binding a scope declares, as "kind:name". Wrangler does not inherit these into [env.*]. */
function bindings(s: Scope): string[] {
  const out: string[] = [];
  for (const d of s.d1_databases ?? []) out.push(`d1:${d.binding}`);
  for (const k of s.kv_namespaces ?? []) out.push(`kv:${k.binding}`);
  for (const v of s.vectorize ?? []) out.push(`vectorize:${v.binding}`);
  if (s.ai) out.push(`ai:${s.ai.binding}`);
  for (const w of s.workflows ?? []) out.push(`workflow:${w.binding}`);
  for (const d of s.durable_objects?.bindings ?? []) out.push(`do:${d.name}`);
  for (const r of s.ratelimits ?? []) out.push(`ratelimit:${r.name}`);
  for (const key of Object.keys(s.vars ?? {})) out.push(`var:${key}`);
  return out.sort();
}

const PRD_BINDINGS = [
  'ai:AI',
  'd1:DB',
  'do:BATCH_AGENT',
  'kv:CONFIG',
  'var:AI_GATEWAY_ID',
  'var:CLOUDFLARE_ACCOUNT_ID',
  'vectorize:POLICY_INDEX',
  'workflow:RECONCILE',
];

describe('wrangler.jsonc', () => {
  const cfg = loadJsonc();
  const scopes: Array<[string, Scope]> = [
    ['default', cfg],
    ['staging', cfg.env.staging],
    ['production', cfg.env.production],
  ];

  it.each(scopes)('%s declares exactly the bindings the PRD lists', (_name, s) => {
    expect(bindings(s)).toEqual(PRD_BINDINGS);
  });

  it('fails if any top-level binding is missing or misnamed under env.staging or env.production', () => {
    const top = bindings(cfg);
    expect(top.length).toBeGreaterThan(0);
    expect(bindings(cfg.env.staging)).toEqual(top);
    expect(bindings(cfg.env.production)).toEqual(top);
  });

  it.each(scopes)('%s has no R2 binding (R2 needs a card; files live in D1)', (_n, s) => {
    expect(s.r2_buckets).toBeUndefined();
  });

  it.each(scopes)('%s uses a SQLite-backed Durable Object (Workers Free requires it)', (_n, s) => {
    const m = s.migrations ?? [];
    expect(m.flatMap((x) => x.new_sqlite_classes ?? [])).toContain('BatchAgent');
    expect(m.flatMap((x) => x.new_classes ?? [])).toEqual([]);
  });

  it.each(scopes)('%s sets workers_dev true and preview_urls false explicitly', (_n, s) => {
    expect(s.workers_dev).toBe(true);
    expect(s.preview_urls).toBe(false);
  });

  it('staging and production never share a D1 database', () => {
    const stg = cfg.env.staging.d1_databases?.[0]?.database_name;
    const prod = cfg.env.production.d1_databases?.[0]?.database_name;
    expect(stg).toBeTruthy();
    expect(stg).not.toBe(prod);
  });

  it('staging has real ids; default and production are still placeholders', () => {
    const ids = (s: Scope): string[] => [
      ...(s.d1_databases ?? []).map((d) => d.database_id ?? ''),
      ...(s.kv_namespaces ?? []).map((k) => k.id ?? ''),
      String(s.vars?.AI_GATEWAY_ID ?? ''),
      String(s.vars?.CLOUDFLARE_ACCOUNT_ID ?? ''),
    ];
    for (const id of ids(cfg.env.staging)) expect(id).not.toMatch(/^REPLACE_WITH_/);
    for (const id of ids(cfg)) expect(id).toMatch(/^REPLACE_WITH_/);
    for (const id of ids(cfg.env.production)) expect(id).toMatch(/^REPLACE_WITH_/);
  });
});
