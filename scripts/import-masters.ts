/**
 * Loads a generated split's masters (vendors, POs, GRNs) through POST /v1/masters/import, in small
 * requests so each one stays inside the free plan's per-request limits, then checks the row counts
 * against the split's manifest.json.
 *
 *   node --env-file=.env --import tsx scripts/import-masters.ts --split dev [--dir datagen/out]
 *
 * Reads CONCORD_BASE_URL and CONCORD_CI_TOKEN from the environment. The token is only sent as the
 * Authorization header; it is never printed. Safe to re-run: the import is an upsert.
 */
import './net-setup';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const split = arg('--split', 'dev');
const dir = join(arg('--dir', 'datagen/out'), split);
const perRequest = Number(arg('--pos-per-request', '10'));

const base = (process.env.CONCORD_BASE_URL ?? '').replace(/\/$/, '');
const token = process.env.CONCORD_CI_TOKEN ?? '';
if (!base || !token) {
  console.error('Set CONCORD_BASE_URL and CONCORD_CI_TOKEN (for example with --env-file=.env).');
  process.exit(2);
}

const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const vendors: unknown[] = read('masters/vendors.json');
const pos: Array<{ id: string; lines: unknown[] }> = read('masters/purchase_orders.json');
const grns: Array<{ po_id: string; lines: unknown[] }> = read('masters/grns.json');
const manifest: { counts: Record<string, number> } = read('manifest.json');

type Counts = Record<'vendors' | 'purchaseOrders' | 'poLines' | 'grns' | 'grnLines', number>;
const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };

async function send(label: string, body: unknown): Promise<Counts> {
  const res = await fetch(`${base}/v1/masters/import`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    console.error(`${label}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  return (await res.json()) as Counts;
}

const sent: Counts = { vendors: 0, purchaseOrders: 0, poLines: 0, grns: 0, grnLines: 0 };
const add = (c: Counts) => {
  for (const k of Object.keys(sent) as Array<keyof Counts>) sent[k] += c[k];
};

// Vendors first, then POs with their GRNs, so every parent exists before its children.
for (let i = 0; i < vendors.length; i += 20) {
  add(await send(`vendors ${i}`, { vendors: vendors.slice(i, i + 20) }));
}
for (let i = 0; i < pos.length; i += perRequest) {
  const slice = pos.slice(i, i + perRequest);
  const ids = new Set(slice.map((p) => p.id));
  add(
    await send(`purchase orders ${i}`, {
      purchase_orders: slice,
      grns: grns.filter((g) => ids.has(g.po_id)),
    }),
  );
}

const res = await fetch(`${base}/v1/masters/counts`, { headers });
const now = (await res.json()) as Counts;
// Line counts come from the manifest, not from the files being sent, so a stale split cannot agree with itself.
const expected: Counts = {
  vendors: manifest.counts.vendors ?? -1,
  purchaseOrders: manifest.counts.purchase_orders ?? -1,
  poLines: manifest.counts.po_lines ?? -1,
  grns: manifest.counts.grns ?? -1,
  grnLines: manifest.counts.grn_lines ?? -1,
};
console.log('manifest.json  ', JSON.stringify(expected));
console.log('sent           ', JSON.stringify(sent));
console.log('in the database', JSON.stringify(now));
// The database holds every split imported so far (dev and test share one vendor master), so its totals
// can only be at least this split's counts. What must equal the manifest is what this run sent; each
// upsert is idempotent, so a count of rows sent that matches the manifest means every row was accepted.
const keys = Object.keys(expected) as Array<keyof Counts>;
const sentOk = keys.every((k) => sent[k] === expected[k]);
const dbOk = keys.every((k) => now[k] >= expected[k]);
console.log(
  sentOk && dbOk
    ? 'counts match manifest.json (rows sent equal the manifest; the database holds at least that many)'
    : 'COUNTS DO NOT MATCH manifest.json',
);
const ok = sentOk && dbOk;
process.exit(ok ? 0 : 1);
