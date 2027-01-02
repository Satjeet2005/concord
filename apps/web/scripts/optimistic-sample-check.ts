/**
 * Real Chrome, API mocked at the network edge (nothing reaches a server): the optimistic sample
 * start. Needs a dev server with VITE_USE_API=1 VITE_API_BASE_URL=same-origin.
 *   node --import tsx scripts/optimistic-sample-check.ts --base http://localhost:5199
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';

const base = process.argv[process.argv.indexOf('--base') + 1] ?? 'http://localhost:5173';
const out = new URL('../../../docs/design/screenshots/optimistic-sample', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const batch = {
  id: 'bat_s',
  name: null,
  source: 'sample',
  status: 'processing',
  workflowId: null,
  createdAt: 1,
  completedAt: null,
  counts: {
    documents: 0,
    invoices: Object.fromEntries(
      [
        'received',
        'extracted',
        'validated',
        'matched',
        'ready',
        'exception',
        'on_hold',
        'approved',
        'rejected',
        'failed',
      ].map((k) => [k, 0]),
    ),
  },
};

async function setup(mode: 'ok' | '429', delayMs: number, frames = false) {
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const posts: number[] = [];
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/v1/batches/sample') {
      posts.push(Date.now());
      await new Promise((r) => setTimeout(r, delayMs));
      return mode === 'ok'
        ? route.fulfill({ status: 202, json: { batchId: 'bat_s', visitorToken: 'vis_abc' } })
        : route.fulfill({
            status: 429,
            contentType: 'application/problem+json',
            json: {
              type: 'x',
              title: 'Rate limited',
              status: 429,
              code: 'RATE_LIMITED',
              detail: 'The sample batch has reached its daily limit; try again tomorrow.',
            },
          });
    }
    if (url.pathname === '/v1/batches/bat_s') return route.fulfill({ json: batch });
    if (url.pathname === '/v1/batches/bat_s/invoices')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404, json: {} });
  });
  const sockets: string[] = [];
  const events: string[] = [];
  await page.routeWebSocket(/agents\/batch-agent/, (ws) => {
    if (frames) {
      // The Agent starts about a second after the 202: first "idle, nothing in it", documents later.
      const counts = {
        docs: 0,
        invoices: 0,
        ready: 0,
        exception: 0,
        on_hold: 0,
        approved: 0,
        failed: 0,
      };
      const frame = (status: string, docs: Record<string, unknown>) =>
        JSON.stringify({
          type: 'cf_agent_state',
          state: {
            batchId: 'bat_s',
            status,
            docs,
            counts: { ...counts, docs: Object.keys(docs).length },
          },
        });
      ws.send(frame('idle', {}));
      setTimeout(
        () =>
          ws.send(
            frame('processing', {
              doc_po1: { kind: 'po', step: 'parse', status: 'done' },
              doc_inv1: { kind: 'invoice', step: 'extract', status: 'running' },
            }),
          ),
        2500,
      );
    }
    const n = sockets.push(ws.url());
    // Log closes too: a dev-only StrictMode remount opens a socket, closes it, and opens a second one.
    ws.onClose(() => events.push(`socket ${n} closed`));
    events.push(`socket ${n} opened`);
  });
  return { browser, page, posts, sockets, events };
}
const at = (p: Page) => p.url().replace(base, '');
/** Every "sample batch" button on the page, and how many of them sit in the page body (not the header). */
const sampleButtons = async (p: Page) =>
  `${await p.getByRole('button', { name: /sample batch/i }).count()} on the page, ${await p
    .locator('#main')
    .getByRole('button', { name: /sample batch/i })
    .count()} in the body`;
const cta = (p: Page) => p.getByRole('button', { name: 'Run the sample batch' });

// 1. happy path with a 1.5 s POST
{
  const { browser, page, posts, sockets, events } = await setup('ok', 1500);
  // In-page timing: the click event to the history change and to the first paint of the pending view.
  await page.addInitScript(() => {
    const w = window as unknown as { __t: Record<string, number> };
    w.__t = {};
    document.addEventListener(
      'click',
      () => {
        w.__t.click = performance.now();
      },
      true,
    );
    const orig = history.pushState.bind(history);
    history.pushState = (...a: Parameters<typeof history.pushState>) => {
      w.__t.push ??= performance.now();
      return orig(...a);
    };
    new MutationObserver(() => {
      if (!w.__t.pending && document.body?.textContent?.includes('Setting up your sample batch')) {
        w.__t.pending = performance.now();
        requestAnimationFrame(() => {
          w.__t.frame = performance.now();
        });
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await cta(page).first().click();
  await page.waitForURL('**/live');
  await page.getByRole('heading', { name: 'Setting up your sample batch…' }).waitFor();
  await page.waitForTimeout(100);
  const tm = await page.evaluate(() => (window as unknown as { __t: Record<string, number> }).__t);
  const d = (k: string) => Math.round((tm[k] ?? Number.NaN) - (tm.click ?? Number.NaN));
  console.log(
    `click -> history change ${d('push')} ms, -> pending view committed ${d('pending')} ms, -> next frame ${d('frame')} ms; url ${at(page)}, POSTs so far: ${posts.length}`,
  );
  console.log(`pending: sample buttons: ${await sampleButtons(page)}`);
  await page.screenshot({ path: join(out, '1-pending.png') });
  await page.waitForURL('**/live?batch=bat_s');
  console.log(`url after response: ${at(page)}`);
  await page.getByRole('heading', { name: 'Preparing your sample batch…' }).waitFor();
  await page.waitForTimeout(400);
  console.log(`with a batch: sample buttons: ${await sampleButtons(page)}`);
  await page.screenshot({ path: join(out, '2-connected.png') });
  console.log(`sockets: ${JSON.stringify(sockets)}, POSTs: ${posts.length}`);
  console.log(`socket events: ${events.join(', ')}`);
  await page.goBack();
  console.log(`after Back: ${at(page) || '/'}`);
  await browser.close();
}
// 2. 429
{
  const { browser, page } = await setup('429', 600);
  await page.goto(base, { waitUntil: 'networkidle' });
  const t1 = Date.now();
  await cta(page).first().click();
  await page.waitForURL('**/live');
  console.log(`429 run: url after click +${Date.now() - t1} ms`);
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  console.log(
    `429: url ${at(page)}; message shown: ${await page.getByText(/daily limit/).isVisible()}; Back to home: ${await page.getByRole('button', { name: 'Back to home' }).isVisible()}`,
  );
  console.log(`failed: sample buttons: ${await sampleButtons(page)}`);
  await page.screenshot({ path: join(out, '3-failed.png') });
  await page.getByRole('button', { name: 'Back to home' }).click();
  console.log(`Back to home -> ${at(page) || '/'}`);
  await browser.close();
}
// 3. double click and reload during pending
{
  const { browser, page, posts } = await setup('ok', 3000);
  await page.goto(base, { waitUntil: 'networkidle' });
  await cta(page).first().dblclick();
  await page.waitForTimeout(300);
  console.log(`double click: POSTs ${posts.length}, url ${at(page)}`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'No batch is running' }).waitFor();
  await page.waitForTimeout(800);
  console.log(
    `reload during pending: url ${at(page)}, no-batch state with button: ${await page.locator('#main').getByRole('button', { name: 'Run the sample batch' }).isVisible()}, POSTs ${posts.length}`,
  );
  console.log(`no-batch state: sample buttons: ${await sampleButtons(page)}`);
  await page.screenshot({ path: join(out, '4-reload.png') });
  await browser.close();
}
// 4. the first frame after the 202 is idle with no documents: that is "Preparing", not empty
{
  const { browser, page } = await setup('ok', 200, true);
  await page.goto(base, { waitUntil: 'networkidle' });
  await cta(page).first().click();
  await page.waitForURL('**/live?batch=bat_s');
  await page.waitForTimeout(1200);
  const n = (t: string | RegExp) => page.getByText(t).count();
  console.log(
    `idle frame: heading "${await page
      .getByRole('heading', { name: /Preparing|documents read|Connecting/ })
      .first()
      .textContent()}"; "0 of 0 documents read": ${await n(/0 of 0 documents read/)}, "No documents in this batch yet.": ${await n('No documents in this batch yet.')}, "No batch is running": ${await n('No batch is running')}, "Batch complete": ${await n('Batch complete')}, KPI "Exceptions": ${await n('Exceptions')}`,
  );
  await page.screenshot({ path: join(out, '5-idle-frame.png') });
  await page.getByRole('heading', { name: '1 of 2 documents read' }).waitFor({ timeout: 5000 });
  console.log(
    `first documents: heading "1 of 2 documents read", KPI "Exceptions": ${await n('Exceptions')}, "Preparing…": ${await n(/Preparing/)}`,
  );
  await page.screenshot({ path: join(out, '6-first-documents.png') });
  await browser.close();
}
