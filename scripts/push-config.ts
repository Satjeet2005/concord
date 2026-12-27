/**
 * Validate the config files with the zod schemas, then write them to the CONFIG KV namespace.
 * This replaces the PUT /v1/config/* routes the PRD once listed (decision 0040).
 *
 *   pnpm tsx scripts/push-config.ts --target local|staging [--only limits,models,policy,prices] [--dry-run]
 *
 * Nothing is written when any file fails validation. `--dry-run` validates and prints the plan.
 * Today the Worker reads `config:limits` and `config:models` from KV (else the bundled default);
 * `config:policy` and `config:prices` are stored for when the Worker reads them, and until then a
 * policy or price change ships with a deploy.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import {
  LimitsConfig,
  ModelsConfig,
  PolicyConfig,
  PricesConfig,
} from '../packages/contracts/src/index.ts';

const cfg = join(import.meta.dirname, '../apps/api/config');
const ENTRIES: Record<string, { key: string; file: string; schema: z.ZodType }> = {
  limits: { key: 'config:limits', file: 'limits.default.json', schema: LimitsConfig },
  models: { key: 'config:models', file: 'models.default.json', schema: ModelsConfig },
  prices: { key: 'config:prices', file: 'prices.default.json', schema: PricesConfig },
  policy: { key: 'config:policy', file: 'policy/ap_policy.json', schema: PolicyConfig },
};

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const target = arg('--target');
if (target !== 'local' && target !== 'staging') {
  console.error('usage: push-config.ts --target local|staging [--only a,b] [--dry-run]');
  process.exit(1);
}
const only = (arg('--only') ?? Object.keys(ENTRIES).join(',')).split(',');
const unknown = only.filter((n) => !ENTRIES[n]);
if (unknown.length) {
  console.error(
    `unknown config: ${unknown.join(', ')} (choose from ${Object.keys(ENTRIES).join(', ')})`,
  );
  process.exit(1);
}

const plan: { key: string; value: string }[] = [];
let bad = 0;
for (const name of only) {
  const e = ENTRIES[name];
  if (!e) continue;
  const parsed = e.schema.safeParse(JSON.parse(readFileSync(join(cfg, e.file), 'utf8')));
  if (!parsed.success) {
    bad++;
    console.error(
      `${name}: invalid\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`,
    );
  } else {
    plan.push({ key: e.key, value: JSON.stringify(parsed.data) });
  }
}
if (bad) process.exit(1);

if (process.argv.includes('--dry-run')) {
  for (const p of plan) console.log(`would write ${p.key} (${p.value.length} bytes) to ${target}`);
  process.exit(0);
}
const where = target === 'staging' ? ['--env', 'staging', '--remote'] : ['--local'];
for (const p of plan) {
  execFileSync(
    'pnpm',
    ['exec', 'wrangler', 'kv', 'key', 'put', '--binding', 'CONFIG', ...where, p.key, p.value],
    { cwd: join(import.meta.dirname, '../apps/api'), stdio: ['ignore', 'ignore', 'inherit'] },
  );
  console.log(`wrote ${p.key} (${target})`);
}
