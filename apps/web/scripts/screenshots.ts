/**
 * Visual check (UI_BRIEF U-12 rule, applied after every screen ticket): screenshots the web app and
 * the prototype at 1440 px so they can be read side by side in docs/design/screenshots/.
 *
 *   pnpm screenshots            # starts the dev server itself, uses the installed Chrome
 *   pnpm screenshots -- --base http://localhost:5173   # use a server that is already running
 *
 * Output: docs/design/screenshots/web/*.png and docs/design/screenshots/prototype/*.png.
 * The prototype loads Tailwind, Lucide and the fonts from CDNs, so that half needs network.
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';

const here = new URL('.', import.meta.url).pathname;
const out = join(here, '../../../docs/design/screenshots');
const prototype = `file://${join(here, '../../../docs/design/prototype.html')}`;
const argBase = process.argv.indexOf('--base');
const external = argBase > -1 ? process.argv[argBase + 1] : undefined;
const port = 5199;
const base = external ?? `http://localhost:${port}`;

async function waitFor(url: string, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`dev server did not answer at ${url}`);
}

async function shot(page: Page, dir: string, name: string, full = false) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, dir, `${name}.png`), fullPage: full });
  console.log(`${dir}/${name}.png`);
}

async function main() {
  mkdirSync(join(out, 'web'), { recursive: true });
  mkdirSync(join(out, 'prototype'), { recursive: true });
  let server: ChildProcess | undefined;
  if (!external) {
    server = spawn('npx', ['react-router', 'dev', '--port', String(port)], {
      cwd: join(here, '..'),
      stdio: 'ignore',
      detached: true, // own process group, so the whole tree can be stopped
    });
    await waitFor(`${base}/dev/components`);
  }
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();

    // The web app
    // The first dev-server load re-optimises dependencies and reloads, so wait for the app itself.
    await page.goto(`${base}/dev/components`);
    await page.getByRole('heading', { level: 1, name: 'Components' }).waitFor({ timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready);
    await shot(page, 'web', 'components', true);

    // The landing page (U-13): Overview, then the 3-way trace
    await page.goto(`${base}/`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await shot(page, 'web', 'landing');
    await page.getByRole('button', { name: 'How matching works' }).click();
    await shot(page, 'web', 'landing-trace');
    await page.goto(`${base}/impact`);
    await page.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready);
    await shot(page, 'web', 'shell');
    await page.goto(`${base}/queue`);
    await page.getByRole('heading', { name: /^Issues/ }).waitFor({ timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready);
    await shot(page, 'web', 'queue');
    await page.getByRole('checkbox', { name: /Select all ready/ }).check();
    await shot(page, 'web', 'queue-selected');
    await page.goto(`${base}/issues`);
    await page
      .getByRole('navigation', { name: 'Invoices with issues' })
      .waitFor({ timeout: 60_000 });
    await page.getByRole('article').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await shot(page, 'web', 'issues');
    await page
      .getByRole('navigation', { name: 'Invoices with issues' })
      .getByRole('button', { name: /Possible duplicate/ })
      .first()
      .click();
    await page.getByRole('table', { name: /earlier one/ }).waitFor();
    await shot(page, 'web', 'issues-duplicate');
    await page.getByRole('link', { name: 'Open full review' }).click();
    await page.getByRole('heading', { name: 'Checks' }).waitFor({ timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready);
    await shot(page, 'web', 'review', true);
    // One invoice per layout, every cited box outlined, one field highlighted (viewer-<layout>.png).
    const viewerRows = JSON.parse(
      readFileSync(new URL('../test/fixtures/viewer.json', import.meta.url), 'utf8'),
    ) as Record<string, { layout: string }>;
    const perLayout = new Map<string, string>();
    for (const [id, v] of Object.entries(viewerRows))
      if (!perLayout.has(v.layout)) perLayout.set(v.layout, id);
    for (const [layout, id] of perLayout) {
      await page.goto(`${base}/queue/${id}`);
      await page.getByRole('img', { name: /^Page 1 of the invoice/ }).waitFor({ timeout: 60_000 });
      await page.waitForFunction(() => {
        const c = document.querySelector('canvas');
        return !!c && c.width > 0 && document.querySelector('[data-field]') !== null;
      });
      await page.addStyleTag({
        content: '[data-field]{border-color:rgb(53,108,214)!important;border-width:1px}',
      });
      // Zoom in so the text is readable, then hover Grand total (on the page that has it).
      await page.getByRole('button', { name: 'Zoom in' }).click();
      for (let n = 0; n < 3; n++) {
        const hit = page.getByRole('button', { name: 'Grand total', exact: true });
        if ((await hit.count()) > 0) {
          await hit.first().hover();
          break;
        }
        await page.getByRole('button', { name: 'Next page' }).click();
        await page.waitForTimeout(400);
      }
      await page.waitForTimeout(500);
      await page.getByRole('img', { name: /of the invoice/ }).evaluate((c) => c.scrollIntoView());
      const viewer = page
        .locator('div.rounded-tray', { has: page.getByRole('button', { name: 'Fit width' }) })
        .first();
      await page.waitForTimeout(300);
      await viewer.screenshot({ path: join(out, 'web', `viewer-${layout}.png`) });
      console.log(`web/viewer-${layout}.png`);
    }
    await page.goto(`${base}/queue`);
    await page.getByRole('heading', { name: /^Issues/ }).waitFor({ timeout: 60_000 });
    await page.keyboard.press('Control+k');
    await shot(page, 'web', 'palette');
    await page.keyboard.press('Escape');
    // The API screens have no fixture form: the shots below answer their requests from this script
    // (numbers are illustrative, not from a run), so the layout can be compared with the prototype.
    const json = (body: unknown) => ({
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
    await page.route('**/v1/metrics/summary*', (r) =>
      r.fulfill(
        json({
          window: { batchId: null, from: null, to: null, invoices: 40 },
          touchless: { count: 22, rate: 0.55 },
          exceptionsByCode: [
            { code: 'PRICE_VARIANCE', count: 7 },
            { code: 'DUPLICATE_INVOICE', count: 4 },
            { code: 'NO_RECEIPT', count: 3 },
          ],
          amountAtRiskCaughtPaise: 12345600,
          cost: {
            llmCalls: 120,
            inputTokens: 100000,
            outputTokens: 20000,
            billedMicroUsd: 0,
            paidEquivMicroUsd: 1500000,
            billedPerInvoiceUsd: 0,
            paidEquivPerInvoiceUsd: 0.0375,
          },
          latencyMs: { p50: 4200, p95: 9000, samples: 22 },
        }),
      ),
    );
    const run = {
      id: 'run_1',
      gitSha: 'abcdef0123',
      split: 'dev',
      promptVersion: 'extract.invoice@v3',
      models: ['gemini-flash-lite'],
      createdAt: 1_700_000_000_000,
      gatesPassed: false,
      cases: 10,
      passedCases: 9,
      kind: 'held-out',
      heldOut: true,
      label: 'Held-out test split (T-26b)',
      note: null,
      metrics: [
        {
          name: 'false_approval_rate',
          label: 'False approval rate',
          value: 0,
          gate: { op: '<=', bound: 0 },
          passed: true,
        },
        {
          name: 'exception_recall',
          label: 'Exception recall',
          value: 0.9,
          gate: { op: '>=', bound: 0.95 },
          passed: false,
        },
        { name: 'route_accuracy', label: 'Route accuracy', value: 0.97, gate: null, passed: null },
      ],
      byCode: [{ code: 'PRICE_VARIANCE', recall: 1, precision: 0.8 }],
      caseResults: [],
    };
    await page.route('**/v1/eval-runs**', (r) =>
      r.fulfill(json(r.request().url().endsWith('run_1') ? run : { items: [run] })),
    );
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
    await page.getByLabel('Your question').fill('Which vendor has open exceptions?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await page.getByText(/Verified against the ledger/).waitFor();
    await shot(page, 'web', 'ask-drawer');
    await page.keyboard.press('Escape');
    for (const [route, ready] of [
      ['drop', 'Load sample batch'],
      ['live', 'Pipeline trace'],
      ['impact', '55.0% touchless'],
      ['evals', '9 of 10 cases pass'],
    ] as const) {
      await page.goto(`${base}/${route}`);
      await page.getByText(ready).first().waitFor({ timeout: 60_000 });
      await page.evaluate(() => document.fonts.ready);
      await shot(page, 'web', route);
    }
    await page.goto(`${base}/queue`);
    await page.getByRole('heading', { name: /^Issues/ }).waitFor({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Help' }).click();
    await shot(page, 'web', 'help');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Clerk/ }).click();
    await shot(page, 'web', 'role-switcher');

    // The prototype
    await page.goto(prototype, { waitUntil: 'networkidle' });
    await shot(page, 'prototype', 'queue');
    for (const route of ['drop', 'live', 'issues', 'impact', 'evals']) {
      await page.locator(`[data-nav="${route}"]`).first().click();
      await shot(page, 'prototype', route);
    }
    await page.locator('[data-nav="queue"]').first().click();
    await page.keyboard.press('Control+k');
    await shot(page, 'prototype', 'palette');
  } finally {
    await browser.close();
    if (server?.pid) process.kill(-server.pid);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
