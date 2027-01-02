/**
 * Validate the config files with the zod schemas, then write them to the CONFIG KV namespace.
 * This replaces the PUT /v1/config/* routes the PRD once listed (decision 0040).
 *
 *   pnpm tsx scripts/push-config.ts --target local|staging [--only limits,models] [--dry-run]
 *
 * Nothing is written when any file fails validation. `--dry-run` validates and prints the plan.
 * Only what the Worker reads from KV: `config:limits` and `config:models` (else the bundled default).
 * Policy and prices stay bundled: a change goes through a PR and a deploy, so it is tested, pinned
 * and auditable.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import { overBudget } from '../apps/api/src/sample-budget.ts';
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
    // The public and internal sample caps share one write budget (decision 0052).
    const limits = name === 'limits' ? (parsed.data as LimitsConfig) : null;
    const over =
      limits && overBudget(limits.sample.batchesPerDay, limits.sample.internalBatchesPerDay);
    if (over) {
      bad++;
      console.error(`limits: ${over}`);
    } else {
      plan.push({ key: e.key, value: JSON.stringify(parsed.data) });
    }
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
