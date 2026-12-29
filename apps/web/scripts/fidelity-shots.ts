/**
 * Fidelity pass screenshots (docs/design/FIDELITY.md): Queue, Review, Issues, Live, Drop, Ask and the
 * Batch summary, prototype and app, 1440x900.
 *
 *   node --import tsx scripts/fidelity-shots.ts --phase before|after [--base http://localhost:5173]
 *
 * Output: docs/design/screenshots/fidelity/<phase>/{web,prototype}/<screen>.png (prototype: before only).
 * The app runs on fixtures (the dev server's default); the prototype needs network for its CDNs.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';

const here = new URL('.', import.meta.url).pathname;
const arg = (n: string) => {
  const i = process.argv.indexOf(n);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const phase = arg('--phase') ?? 'after';
const base = arg('--base') ?? 'http://localhost:5173';
const out = join(here, '../../../docs/design/screenshots/fidelity', phase);
const prototype = `file://${join(here, '../../../docs/design/prototype.html')}`;

async function shot(page: Page, dir: string, name: string, full = false) {
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, dir, `${name}.png`), fullPage: full });
  console.log(`${phase}/${dir}/${name}.png`);
}

async function main() {
  mkdirSync(join(out, 'web'), { recursive: true });
  mkdirSync(join(out, 'prototype'), { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    const ready = async () => {
      await page.evaluate(() => document.fonts.ready);
    };

    // --- the app
    await page.goto(`${base}/queue`);
    await page.getByRole('heading', { name: /^Issues/ }).waitFor({ timeout: 60_000 });
    await ready();
    await shot(page, 'web', 'queue');
    await shot(page, 'web', 'queue-full', true);
    await page.getByRole('checkbox', { name: /Select all ready/ }).check();
    await shot(page, 'web', 'queue-selected');
    await page.goto(`${base}/queue`);
    await page.getByRole('heading', { name: /^Issues/ }).waitFor();
    await page
      .getByText(/invoices in/i)
      .first()
      .evaluate((e) => e.scrollIntoView());
    await shot(page, 'web', 'batch-summary');

    await page.goto(`${base}/issues`);
    await page.getByRole('article').first().waitFor({ timeout: 60_000 });
    await ready();
    await shot(page, 'web', 'issues');
    await shot(page, 'web', 'issues-full', true);
    await page.getByRole('link', { name: 'Open full review' }).click();
    await page.getByRole('heading', { name: 'Checks' }).waitFor({ timeout: 60_000 });
    await ready();
    await shot(page, 'web', 'review');
    await shot(page, 'web', 'review-full', true);

    // Live has no fixture form: answer its socket with state built from the fixture invoices (the
    // numbers are the fixtures', the trace is illustrative), so the populated page can be compared.
    await page.goto(`${base}/queue`);
    await page.getByRole('heading', { name: /^Issues/ }).waitFor({ timeout: 60_000 });
    const fx = await page.evaluate(async () => {
      const m = await import(/* @vite-ignore */ '/app/data/fixtures.ts');
      return m.fixtureItems().map((i: { id: string; docId: string; status: string }) => ({
        id: i.id,
        docId: i.docId,
        status: i.status,
      }));
    });
    const pick = (st: string, n: number) =>
      fx.filter((i: { status: string }) => i.status === st).slice(0, n);
    const shown = [...pick('ready', 3), ...pick('exception', 3)];
    const docs: Record<string, unknown> = {};
    for (const i of shown)
      docs[i.docId] = {
        kind: 'invoice',
        invoiceId: i.id,
        step: i.status === 'ready' ? 'explain' : 'match',
        status: i.status === 'ready' ? 'done' : 'failed',
      };
    const count = (st: string) => fx.filter((i: { status: string }) => i.status === st).length;
    const frame = JSON.stringify({
      type: 'cf_agent_state',
      state: {
        batchId: 'bat_fixture',
        status: 'done',
        docs,
        counts: {
          docs: shown.length,
          invoices: shown.length,
          ready: count('ready'),
          exception: count('exception'),
          on_hold: count('on_hold'),
          approved: count('approved'),
          failed: count('failed'),
        },
      },
    });
    await page.routeWebSocket(/agents\/batch-agent/, (ws) => {
      ws.send(frame);
    });
    await page.goto(`${base}/live`);
    await page.getByText(/documents read/).waitFor({ timeout: 30_000 });
    await ready();
    await shot(page, 'web', 'live');
    await page.unroute('**/*').catch(() => {});
    await page.goto(`${base}/drop`);
    await page.waitForTimeout(800);
    await ready();
    await shot(page, 'web', 'drop');
    await page.goto(`${base}/queue`);
    await page.getByRole('heading', { name: /^Issues/ }).waitFor();
    await page.route('**/v1/ask', (r) =>
      r.fulfill({
        contentType: 'text/event-stream',
        body: [
          {
            type: 'text-delta',
            id: '1',
            delta: 'Acme has 2 open exceptions, both price variances.',
          },
          {
            type: 'data-citations',
            data: {
              verified: true,
              links: [{ resultId: 'r1', kind: 'invoice', id: 'inv_c_0001', href: null }],
            },
          },
        ]
          .map((p) => `data: ${JSON.stringify(p)}\n\n`)
          .join(''),
      }),
    );
    await page.getByRole('button', { name: 'Ask Concord' }).click();
    await shot(page, 'web', 'ask-empty');
    await page.getByLabel('Your question').fill('Which vendor has open exceptions?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await page.getByText(/Verified against the ledger/).waitFor();
    await shot(page, 'web', 'ask');
    await page.keyboard.press('Escape');

    // --- the prototype
    if (phase === 'before') {
      await page.goto(prototype, { waitUntil: 'networkidle' });
      await shot(page, 'prototype', 'queue');
      await shot(page, 'prototype', 'queue-full', true);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator('[data-row-id]').first().click();
      await shot(page, 'prototype', 'review');
      await shot(page, 'prototype', 'review-full', true);
      await page.locator('[data-nav="queue"]').first().click();
      for (const route of ['issues', 'live', 'drop']) {
        await page.locator(`[data-nav="${route}"]`).first().click();
        await shot(page, 'prototype', route);
        if (route === 'issues') await shot(page, 'prototype', 'issues-full', true);
      }
      await page.locator('[data-nav="queue"]').first().click();
      await page.locator('#header-ask-btn').click();
      await shot(page, 'prototype', 'ask');
    }
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
