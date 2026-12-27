/**
 * Loads the sample batch's PDFs into `blobs` as `samples/{caseId}/{file}` through PUT /v1/samples
 * (CI token). Cases: the first dev case with no injection, plus the first case for each injection
 * type, so the sample shows every exception. Dev split only; the test split is never sampled.
 *
 *   node --env-file=.env --import tsx scripts/load-samples.ts [--dir datagen/out] [--max-cases 14]
 *
 * Needs rendered PDFs (`uv run datagen --seed 42`, not `--no-pdf`). Reads CONCORD_BASE_URL and
 * CONCORD_CI_TOKEN; the token is only sent as the Authorization header. Safe to re-run (upsert).
 */
import './net-setup';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const dir = join(arg('--dir', 'datagen/out'), 'dev');
const maxCases = Number(arg('--max-cases', '14'));
const base = (process.env.CONCORD_BASE_URL ?? '').replace(/\/$/, '');
const token = process.env.CONCORD_CI_TOKEN ?? '';
if (!base || !token) {
  console.error('Set CONCORD_BASE_URL and CONCORD_CI_TOKEN (for example with --env-file=.env).');
  process.exit(2);
}

const labelFiles = readdirSync(join(dir, 'labels'))
  .filter((f) => f.endsWith('.json'))
  .sort();
const chosen: string[] = [];
const seen = new Set<string>();
for (const f of labelFiles) {
  const label = JSON.parse(readFileSync(join(dir, 'labels', f), 'utf8')) as {
    caseId: string;
    injections: Array<{ type: string }>;
  };
  const types = label.injections.map((i) => i.type);
  const key = types.length === 0 ? '(clean)' : null;
  const fresh = key ? !seen.has(key) : types.some((t) => !seen.has(t));
  if (!fresh) continue;
  for (const t of types.length ? types : ['(clean)']) seen.add(t);
  chosen.push(label.caseId);
  if (chosen.length >= maxCases) break;
}

let files = 0;
for (const caseId of chosen) {
  const docDir = join(dir, 'docs', caseId);
  let names: string[];
  try {
    names = readdirSync(docDir).filter((n) => n.endsWith('.pdf'));
  } catch {
    console.error(`No PDFs in ${docDir}. Run the generator without --no-pdf first.`);
    process.exit(1);
  }
  for (const name of names.sort()) {
    const res = await fetch(`${base}/v1/samples`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/pdf',
        'x-sample-key': `${caseId}/${name}`,
      },
      body: readFileSync(join(docDir, name)),
    });
    if (!res.ok) {
      console.error(`${caseId}/${name}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      process.exit(1);
    }
    files++;
  }
}
console.log(`Loaded ${files} files from ${chosen.length} cases: ${chosen.join(', ')}`);
console.log(`Injection types covered: ${[...seen].sort().join(', ')}`);
