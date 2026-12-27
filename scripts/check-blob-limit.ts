/**
 * Finding F14 on a deployed API: does a 1,900,000-byte PDF upload and read back through D1, and is
 * one byte more refused? Creates a throwaway batch with two uploads and never starts it.
 *
 *   node --env-file=.env --import tsx scripts/check-blob-limit.ts
 *
 * Reads CONCORD_BASE_URL and CONCORD_TOKEN_CLERK. Tokens are only sent as the Authorization header.
 * Prints the document id and SHA-256 so the stored row can be compared with a read-only query:
 *   wrangler d1 execute concord-staging-db --env staging --remote --command \
 *     "SELECT key, size, length(data) AS bytes, sha256 FROM blobs WHERE key = 'pdf/<docId>'"
 */
import './net-setup';
import { createHash } from 'node:crypto';

const base = (process.env.CONCORD_BASE_URL ?? '').replace(/\/$/, '');
const token = process.env.CONCORD_TOKEN_CLERK ?? '';
if (!base || !token) {
  console.error('Set CONCORD_BASE_URL and CONCORD_TOKEN_CLERK (for example with --env-file=.env).');
  process.exit(2);
}
const auth = { authorization: `Bearer ${token}` };
const LIMIT = 1_900_000;

const pdf = (size: number): Uint8Array => {
  const out = new Uint8Array(size);
  out.set(new TextEncoder().encode('%PDF-1.4\n'));
  for (let i = 9; i < size; i++) out[i] = (i * 31 + 5) & 0xff;
  return out;
};
const put = (batchId: string, bytes: Uint8Array) =>
  fetch(`${base}/v1/batches/${batchId}/files`, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'application/pdf', 'x-filename': 'f14-check.pdf' },
    body: bytes,
  });

const created = await fetch(`${base}/v1/batches`, {
  method: 'POST',
  headers: { ...auth, 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'F14 blob check' }),
});
if (created.status !== 201) {
  console.error(`create batch: HTTP ${created.status} ${(await created.text()).slice(0, 200)}`);
  process.exit(1);
}
const { batchId } = (await created.json()) as { batchId: string };

const exact = pdf(LIMIT);
const okRes = await put(batchId, exact);
const okBody = await okRes.text();
const sha = createHash('sha256').update(exact).digest('hex');
console.log(`${LIMIT} bytes: HTTP ${okRes.status} ${okBody}`);
console.log(`expected sha256: ${sha}`);

const bigRes = await put(batchId, pdf(LIMIT + 1));
console.log(`${LIMIT + 1} bytes: HTTP ${bigRes.status} ${(await bigRes.text()).slice(0, 300)}`);

const pass = okRes.status === 201 && bigRes.status === 413;
console.log(pass ? 'F14 upload check: PASS' : 'F14 upload check: FAIL');
process.exit(pass ? 0 : 1);
