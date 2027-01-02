/**
 * Creates the showcase batch once (decision 0054): a permanent, pre-reconciled sample batch that
 * `GET /v1/showcase` names and anyone can read with no token.
 *
 *   node --env-file=.env --import tsx scripts/create-showcase.ts [baseUrl] [--dry-run]
 *
 * Steps:
 *   1. GET /v1/showcase: if the showcase exists, print it and stop (exit 0). Nothing is created twice.
 *   2. POST /v1/showcase with the CI token (CONCORD_CI_TOKEN): one slot of today's internal daily
 *      sample budget, never a public one. The sample files replay recorded model answers, so it makes
 *      no provider request.
 *   3. Poll GET /v1/showcase until the batch is done (up to 5 minutes; exit 1 if it fails or is late).
 *   4. Print its invoice counts by status from GET /v1/showcase/batches/{id}.
 *
 * `--dry-run` does step 1 only and says what it would do. Never prints a token.
 */
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const base = (
  args.find((a) => !a.startsWith('--')) ??
  process.env.CONCORD_BASE_URL ??
  'https://concord-api-staging.satjeet2005.workers.dev'
).replace(/\/$/, '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Info {
  batchId: string;
  status: string;
}
const current = async (): Promise<Info | null> => {
  const res = await fetch(`${base}/v1/showcase`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /v1/showcase answered ${res.status}`);
  return (await res.json()) as Info;
};

async function main(): Promise<number> {
  const existing = await current();
  if (existing) {
    console.log(
      `the showcase already exists: ${existing.batchId} (${existing.status}); nothing to do`,
    );
    return 0;
  }
  if (dry) {
    console.log(
      `dry run: there is no showcase on ${base}; it would POST /v1/showcase with the CI token`,
    );
    return 0;
  }
  const token = process.env.CONCORD_CI_TOKEN ?? '';
  if (!token) {
    console.error(
      'CONCORD_CI_TOKEN is not set. Run: node --env-file=.env --import tsx scripts/create-showcase.ts',
    );
    return 1;
  }
  const created = await fetch(`${base}/v1/showcase`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  if (created.status !== 202) {
    console.error(
      `POST /v1/showcase answered ${created.status}: ${(await created.text()).slice(0, 300)}`,
    );
    return 1;
  }
  const { batchId } = (await created.json()) as { batchId: string };
  console.log(`started the showcase batch ${batchId}`);
  const deadline = Date.now() + 5 * 60_000;
  let info: Info | null = null;
  while (Date.now() < deadline) {
    await sleep(3000);
    info = await current();
    if (info && info.status !== 'processing') break;
  }
  if (info?.status !== 'done') {
    console.error(`the showcase did not finish: ${info?.status ?? 'unknown'}`);
    return 1;
  }
  const batch = (await (await fetch(`${base}/v1/showcase/batches/${info.batchId}`)).json()) as {
    counts: { documents: number; invoices: Record<string, number> };
  };
  console.log(`done: ${batch.counts.documents} documents; invoices by status:`);
  for (const [status, n] of Object.entries(batch.counts.invoices))
    if (n > 0) console.log(`  ${status}: ${n}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  },
);
