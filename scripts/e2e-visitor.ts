/**
 * Fresh-visitor smoke test (decision 0048): no stored token, no account. Landing page, then the
 * sample batch, then Live over the WebSocket with the visitor token, then a hold and a release.
 *
 *   node --env-file=.env --import tsx scripts/e2e-visitor.ts [baseUrl]   (default: CONCORD_BASE_URL, else staging)
 *
 * Needs CONCORD_CI_TOKEN: the sample POST carries it, so the batch is drawn from the internal daily
 * budget and never takes a public visitor slot (decision 0052). Without it the script refuses to run,
 * so a test can never spend the public cap by accident. It costs one internal slot and no model
 * request (samples replay recordings). Everything after the POST uses the visitor token it returns.
 * The anonymous public path of the sample POST is covered by unit tests only.
 * `--preflight` checks the environment and exits (deploy:staging runs it before the upload).
 * Exit 0 when every step holds, 1 otherwise. It never prints a token.
 */
const args = process.argv.slice(2);
const base = (
  args.find((a) => !a.startsWith('--')) ??
  process.env.CONCORD_BASE_URL ??
  'https://concord-api-staging.satjeet2005.workers.dev'
).replace(/\/$/, '');

const ciToken = process.env.CONCORD_CI_TOKEN ?? '';
if (!ciToken) {
  console.error(
    'FAIL CONCORD_CI_TOKEN is not set. The E2E draws its sample batch from the internal budget and will not use a public slot. Run it with: node --env-file=.env --import tsx scripts/e2e-visitor.ts',
  );
  process.exit(1);
}

// `--preflight`: only check the environment (deploy:staging runs this before the upload).
if (args.includes('--preflight')) process.exit(0);

let failed = 0;
const step = (ok: boolean, what: string, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ATTEMPTS = 3;

/**
 * Runs `once` again, with backoff, only when it throws before any response arrived (a network error).
 * A response of any status is returned as it is. Only side-effect-free calls may use this: never the
 * sample POST (it spends the daily cap) nor a decision (it changes state).
 */
async function retryNetwork<T>(what: string, once: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      return await once();
    } catch (e) {
      last = e;
      console.log(`warn ${what}: network error on attempt ${attempt} of ${ATTEMPTS}`);
      if (attempt < ATTEMPTS) await sleep(1000 * 2 ** (attempt - 1));
    }
  }
  throw new Error(
    `${what}: no response after ${ATTEMPTS} attempts (${last instanceof Error ? last.message : String(last)})`,
  );
}

async function api(path: string, token: string | null, init: RequestInit = {}, role?: string) {
  const method = init.method ?? 'GET';
  // The CI token is for the sample POST and nothing else: every later step must use the visitor token,
  // as a visitor's browser would. A slip fails the run here instead of passing on a stronger token.
  if (
    token !== null &&
    token === ciToken &&
    !(method === 'POST' && path === '/v1/batches/sample')
  ) {
    throw new Error(
      `the CI token may only be sent on POST /v1/batches/sample, not ${method} ${path}`,
    );
  }
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (role) headers.set('x-concord-role', role);
  if (init.body) headers.set('content-type', 'application/json');
  const call = () => fetch(`${base}${path}`, { ...init, headers });
  if (method === 'GET') return retryNetwork(`GET ${path}`, call);
  // POST and the rest: one attempt. A network error here is reported, never retried.
  try {
    return await call();
  } catch (e) {
    throw new Error(
      `${method} ${path}: network error, not retried (attempt 1 of 1): ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

interface Item {
  id: string;
  status: string;
  supplierName: string | null;
}

async function main() {
  // 1. Landing.
  const landing = await retryNetwork('GET /', () => fetch(`${base}/`));
  step(landing.status === 200, 'landing page loads', `${landing.status}`);
  const healthStart = Date.now();
  step((await api('/v1/health', null)).status === 200, '/v1/health is 200');
  // A bare round trip from wherever this runs: the network floor the sample POST is measured against.
  const healthMs = Date.now() - healthStart;

  // 2. Sample. The CI token on this one call picks the internal budget; the visitor token it returns
  // is what every later step uses, exactly as a visitor's browser would.
  const sampleStart = Date.now();
  const sample = await api('/v1/batches/sample', ciToken, { method: 'POST' });
  const sampleMs = Date.now() - sampleStart;
  step(sample.status === 202, 'POST /v1/batches/sample (internal budget)', `${sample.status}`);
  if (sample.status !== 202) return;
  // The documents and Workflow launches run after the answer (decision 0050). Two bounds: the server's
  // own time (Server-Timing, no network in it) under 1 s, and the client's wait under 1.5 s once the
  // network floor (a /v1/health round trip, measured above) is taken off: from a slow link a bare
  // health call alone takes a second.
  const timingHeader = sample.headers.get('server-timing') ?? '';
  const serverMs = Number(/total;dur=(\d+)/.exec(timingHeader)?.[1] ?? Number.NaN);
  step(
    serverMs < 1000 && sampleMs - healthMs < 1500,
    'POST /v1/batches/sample answers fast (server < 1 s; client < 1.5 s net of the network floor)',
    `server ${serverMs} ms, client ${sampleMs} ms, health round trip ${healthMs} ms; ${timingHeader}`,
  );
  const { batchId, visitorToken } = (await sample.json()) as {
    batchId: string;
    visitorToken?: string;
  };
  step(
    typeof visitorToken === 'string' && visitorToken.length > 20,
    'response carries visitorToken',
  );
  if (!visitorToken) return;
  step(
    visitorToken.startsWith('vis_') && visitorToken !== ciToken,
    'the token is a visitor token (vis_...), not the CI token; every step below uses it',
  );

  // 3. The token is scoped: no token, another batch, and an unlisted route are refused.
  step((await api(`/v1/batches/${batchId}`, null)).status === 401, 'no token: 401');
  step((await api('/v1/batches/bat_other', visitorToken)).status === 404, 'another batch: 404');
  step(
    (await api('/v1/batches', visitorToken, { method: 'POST', body: '{}' })).status === 403,
    'create batch with a visitor token: 403',
  );

  // 4. Live: the socket opens with the subprotocols and frames arrive.
  const wsUrl = `${base.replace(/^http/, 'ws')}/agents/batch-agent/${encodeURIComponent(batchId)}`;
  const anonOpened = await new Promise<boolean>((resolve) => {
    const anon = new WebSocket(wsUrl, ['concord.v1']);
    const timer = setTimeout(() => resolve(true), 10_000);
    anon.onopen = () => {
      clearTimeout(timer);
      anon.close();
      resolve(true);
    };
    anon.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
  });
  step(!anonOpened, 'socket without a token is refused');
  const frames: number[] = [];
  const wsProtocols = ['concord.v1', `bearer.${visitorToken}`];
  let ws = new WebSocket(wsUrl, wsProtocols);
  let opened = false;
  for (let attempt = 1; attempt <= ATTEMPTS && !opened; attempt++) {
    if (attempt > 1) {
      await sleep(1000 * 2 ** (attempt - 2));
      ws = new WebSocket(wsUrl, wsProtocols);
    }
    const sock = ws;
    opened = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 15_000);
      sock.onopen = () => {
        clearTimeout(timer);
        resolve(true);
      };
      sock.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
    });
    if (!opened) console.log(`warn Live socket: no open on attempt ${attempt} of ${ATTEMPTS}`);
  }
  step(opened && ws.protocol === 'concord.v1', 'Live socket opens, server echoes concord.v1');
  ws.onmessage = () => frames.push(Date.now());

  // 5. Wait for the batch to finish.
  let status = '';
  for (let i = 0; i < 40 && status !== 'done'; i++) {
    await sleep(3000);
    const b = (await (await api(`/v1/batches/${batchId}`, visitorToken)).json()) as {
      status: string;
    };
    status = b.status;
  }
  step(status === 'done', 'batch finishes', status);
  step(frames.length > 0, 'Live received frames', `${frames.length}`);
  ws.close();

  // 6. Read, hold, release.
  const list = (await (
    await api(`/v1/batches/${batchId}/invoices?limit=100`, visitorToken)
  ).json()) as {
    items: Item[];
  };
  step(list.items.length > 0, 'invoice list readable', `${list.items.length} invoices`);
  step(
    list.items.some((i) => i.supplierName),
    'supplierName present on the list',
  );

  // 6b. Impact: the visitor's own batch only, whatever batchId it sends. No decision has been made yet.
  type Metrics = { window: { batchId: string | null; invoices: number } };
  const impact = await api('/v1/metrics/summary', visitorToken);
  const own = impact.status === 200 ? ((await impact.json()) as Metrics) : null;
  step(
    own?.window.batchId === batchId && own.window.invoices === list.items.length,
    "Impact returns the visitor's own batch",
    `${impact.status} ${own?.window.invoices ?? '-'} invoices`,
  );
  const other = await api('/v1/metrics/summary?batchId=bat_other', visitorToken);
  const forced = other.status === 200 ? ((await other.json()) as Metrics) : null;
  step(forced?.window.batchId === batchId, 'Impact ignores another batchId', `${other.status}`);
  step((await api('/v1/metrics/summary', null)).status === 401, 'Impact with no token: 401');

  // 6c. Evals: public, no token, the four headline kinds, held-out first.
  const evals = await api('/v1/eval-runs', null);
  const runs =
    evals.status === 200 ? ((await evals.json()) as { items: { kind: string }[] }) : null;
  step(
    JSON.stringify(runs?.items.map((r) => r.kind)) ===
      JSON.stringify(['held-out', 'post-fix-rescore', 'held-out-retired', 'dev-baseline']),
    'Evals with no token lists the four kinds',
    `${evals.status} ${runs?.items.map((r) => r.kind).join(',') ?? ''}`,
  );
  const first = (runs?.items[0] as { id?: string } | undefined)?.id;
  step(
    first !== undefined && (await api(`/v1/eval-runs/${first}`, null)).status === 200,
    'one Evals run loads with no token',
  );

  const target = list.items.find((i) => i.status === 'ready' || i.status === 'exception');
  if (!target) return step(false, 'an invoice to hold');
  step(
    (await api(`/v1/invoices/${target.id}`, visitorToken)).status === 200,
    'invoice detail readable',
  );
  const hold = await api(
    `/v1/invoices/${target.id}/decision`,
    visitorToken,
    {
      method: 'POST',
      body: JSON.stringify({
        action: 'hold',
        reason: 'e2e visitor check',
        reviewMs: 1000,
        expectedStatus: target.status,
      }),
    },
    'clerk',
  );
  step(hold.status === 200, 'visitor as clerk holds an invoice', `${hold.status}`);
  const release = await api(
    `/v1/invoices/${target.id}/decision`,
    visitorToken,
    {
      method: 'POST',
      body: JSON.stringify({
        action: 'release',
        reason: 'e2e visitor check',
        reviewMs: 1000,
        expectedStatus: 'on_hold',
      }),
    },
    'clerk',
  );
  step(release.status === 200, 'and releases it', `${release.status}`);

  // 7. The showcase (decision 0054): read with no token once it exists, and nothing on it can be written.
  const showcase = await api('/v1/showcase', null);
  if (showcase.status === 404) {
    console.log(
      'note no showcase batch yet (scripts/create-showcase.ts); the showcase steps are skipped',
    );
    return;
  }
  const info = (await showcase.json()) as { batchId: string; status: string };
  step(
    showcase.status === 200 && info.status === 'done',
    'showcase is named and done',
    `${info.status}`,
  );
  const scBatch = await api(`/v1/showcase/batches/${info.batchId}`, null);
  step(scBatch.status === 200, 'showcase batch reads with no token', `${scBatch.status}`);
  const scList = await api(`/v1/showcase/batches/${info.batchId}/invoices?limit=5`, null);
  const scItems =
    scList.status === 200
      ? ((await scList.json()) as { items: { id: string; docId: string }[] }).items
      : [];
  step(
    scItems.length > 0,
    'showcase invoices read with no token',
    `${scItems.length} on the first page`,
  );
  const scFirst = scItems[0];
  if (scFirst) {
    step(
      (await api(`/v1/showcase/invoices/${scFirst.id}`, null)).status === 200,
      'showcase invoice detail reads',
    );
    step(
      (await api(`/v1/showcase/documents/${scFirst.docId}/pdf`, null)).status === 200,
      'showcase PDF reads',
    );
    const refused = await api(
      `/v1/invoices/${scFirst.id}/decision`,
      visitorToken,
      {
        method: 'POST',
        body: JSON.stringify({
          action: 'hold',
          reason: 'e2e',
          reviewMs: 1000,
          expectedStatus: 'ready',
        }),
      },
      'clerk',
    );
    step(refused.status === 403, 'a decision on the showcase is refused', `${refused.status}`);
  }
  step((await api('/v1/showcase/metrics/summary', null)).status === 200, 'showcase Impact reads');
  step(
    (await api(`/v1/batches/${info.batchId}`, null)).status === 401,
    'the normal batch route still needs a token',
  );
}

main()
  .catch((e) => step(false, 'stopped', e instanceof Error ? e.message : String(e)))
  .finally(() => {
    console.log(
      failed === 0 ? 'visitor e2e: all steps ok' : `visitor e2e: ${failed} step(s) failed`,
    );
    process.exit(failed === 0 ? 0 : 1);
  });
