/**
 * Copies the recordings a real sample run left in staging D1 (`llm_recordings`) into the repo, so
 * the Worker bundles them and CI can check them (decision 0043). Read-only on the database.
 *
 *   pnpm tsx scripts/export-replay.ts [--db concord-staging-db --env staging]
 *
 * Writes apps/api/config/replay/recordings.json (key -> record) and samples.json (the sample invoice
 * documents: the `samples/` blobs whose document was classified `invoice`).
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = (n: string, d: string) => {
  const i = process.argv.indexOf(n);
  return i < 0 ? d : (process.argv[i + 1] as string);
};
const db = arg('--db', 'concord-staging-db');
const env = arg('--env', 'staging');
const cwd = join(import.meta.dirname, '../apps/api');

function select<T>(sql: string): T[] {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const out = execFileSync(
        'npx',
        ['wrangler', 'd1', 'execute', db, '--env', env, '--remote', '--json', '--command', sql],
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 },
      );
      return (JSON.parse(out) as Array<{ results: T[] }>)[0]?.results ?? [];
    } catch {
      /* the remote query fails on the network now and then: try again */
    }
  }
  throw new Error('cannot read the database');
}

const rows = select<{ key: string; record: string }>(
  'SELECT key, record FROM llm_recordings ORDER BY key',
);
const recordings = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.record)]));
const samples = select<{ sha256: string; file: string }>(
  `SELECT DISTINCT b.sha256 AS sha256, substr(b.key, 9) AS file
   FROM blobs b JOIN documents d ON d.sha256 = b.sha256
   WHERE b.key LIKE 'samples/%' AND d.kind = 'invoice' ORDER BY b.key`,
);
const out = join(cwd, 'config/replay');
writeFileSync(join(out, 'recordings.json'), `${JSON.stringify(recordings, null, 1)}\n`);
writeFileSync(join(out, 'samples.json'), `${JSON.stringify(samples, null, 1)}\n`);
console.log(`${rows.length} recordings, ${samples.length} sample invoices written to ${out}`);
