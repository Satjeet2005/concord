/**
 * Seeds the demo users (D1) and their bearer tokens (KV) for local dev or staging.
 *
 *   node --env-file=.env --import tsx scripts/seed-auth.ts --target staging
 *   CONCORD_TOKEN_CLERK=... CONCORD_TOKEN_MANAGER=... CONCORD_TOKEN_CFO=... \
 *     pnpm tsx scripts/seed-auth.ts --target local
 *
 * Reads CONCORD_TOKEN_CLERK, CONCORD_TOKEN_MANAGER and CONCORD_TOKEN_CFO from the environment. KV
 * gets only the SHA-256 of each token as a key. Tokens are never printed, logged or written to a
 * file, and are removed from the environment of the wrangler processes this starts.
 */
import './net-setup';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAuthSeed, usersSql } from '../apps/api/src/seed/auth.ts';
import { PolicyConfig } from '../packages/contracts/src/policy.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const apiDir = join(root, 'apps', 'api');

const target = process.argv[process.argv.indexOf('--target') + 1];
if (target !== 'local' && target !== 'staging') {
  console.error('usage: seed-auth.ts --target local|staging');
  process.exit(2);
}

const need = ['CONCORD_TOKEN_CLERK', 'CONCORD_TOKEN_MANAGER', 'CONCORD_TOKEN_CFO'];
const missing = need.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(', ')}`);
  process.exit(2);
}

const policy = PolicyConfig.parse(
  JSON.parse(readFileSync(join(apiDir, 'config', 'policy', 'ap_policy.json'), 'utf8')),
);
const seed = await buildAuthSeed(policy, {
  clerk: process.env.CONCORD_TOKEN_CLERK ?? '',
  manager: process.env.CONCORD_TOKEN_MANAGER ?? '',
  cfo: process.env.CONCORD_TOKEN_CFO ?? '',
});

// wrangler gets the environment without any token in it.
const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith('CONCORD_')),
);
const where = target === 'staging' ? ['--env', 'staging', '--remote'] : ['--local'];
const wrangler = (args: string[]) =>
  execFileSync('pnpm', ['exec', 'wrangler', ...args], {
    cwd: apiDir,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const dir = mkdtempSync(join(tmpdir(), 'concord-seed-'));
try {
  const file = join(dir, 'users.sql');
  writeFileSync(file, `${usersSql(seed.users)}\n`);
  wrangler(['d1', 'execute', 'DB', ...where, '--file', file]);
  for (const entry of seed.kv) {
    wrangler(['kv', 'key', 'put', '--binding', 'CONFIG', ...where, entry.key, entry.value]);
  }
} catch (err) {
  const e = err as { stderr?: Buffer; message?: string };
  console.error(`wrangler failed: ${(e.stderr?.toString() || e.message || '').slice(0, 800)}`);
  process.exit(1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`seeded ${seed.users.length} users and ${seed.kv.length} token entries (${target})`);
