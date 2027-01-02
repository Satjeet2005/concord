/**
 * Real Chrome: the one-time role hint never covers page content. For Live, Queue and Review at
 * 1280, 1366 and 1440 px, with the hint open:
 *   1. the named primary actions are hit by their own pixels (`document.elementFromPoint` at the
 *      centre and four inner points returns the button or something inside it),
 *   2. no button, link or input in the page body lies under the hint (by hit test and by box),
 *   3. the hint is part of the header: inside it, clear of the page body, and inside the viewport.
 * Then the role menu opens over the open hint and its options can be clicked, "Got it" and picking a
 * role dismiss it, and the dismissal is remembered for the tab.
 *
 * The dev server runs on the fixtures (no VITE_USE_API); the hint is opened by seeding a visitor
 * token for a stored batch, which is all it needs. Nothing reaches a server.
 *   node --import tsx scripts/role-hint-check.ts --base http://localhost:5199
 * Exit code 1 when anything is covered.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';

const base = process.argv[process.argv.indexOf('--base') + 1] ?? 'http://localhost:5173';
const out = new URL('../../../docs/design/screenshots/role-hint', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const WIDTHS = [1280, 1366, 1440];
const HINT = "You're acting as Manager";
/** The primary actions of each screen: what a reviewer is about to click. */
const PRIMARY = {
  Live: [/^Open invoice queue$/],
  Queue: [/^Approve/, /^Hold/, /^Reject/, /^Ready/, /^Exceptions/, /^All/],
  Review: [/^Approve/, /^Hold/, /^Reject/, /^Release/, /^Escalate/],
} as const;

const SEEDED = `
  window.__name = (f) => f;
  if (!sessionStorage.getItem('concord.batchId')) {
    sessionStorage.setItem('concord.batchId', 'bat_s');
    sessionStorage.setItem('concord.visitor.v1', JSON.stringify({ bat_s: 'vis_abc' }));
  }
`;

type Measure = Awaited<ReturnType<typeof measure>>;
async function measure(page: Page, primary: readonly RegExp[]) {
  const patterns = primary.map((r) => r.source);
  return page.evaluate((sources) => {
    const hint = [...document.querySelectorAll('[role="status"]')].find((e) =>
      e.textContent?.includes("You're acting as Manager"),
    ) as HTMLElement | undefined;
    const hr = hint?.getBoundingClientRect();
    const main = document.querySelector('#main') as HTMLElement | null;
    const header = document.querySelector('header') as HTMLElement | null;
    const mr = main?.getBoundingClientRect();
    const box = (r?: DOMRect) =>
      r && {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    const visible = (e: Element) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const label = (e: Element) =>
      `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40)}"`;
    // The centre and the four quartile points: well inside the box, so a fully rounded pill (no paint
    // at its corners) still counts as hit by itself.
    const points = (r: DOMRect) =>
      [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + r.width * 0.25, r.top + r.height * 0.25],
        [r.left + r.width * 0.75, r.top + r.height * 0.25],
        [r.left + r.width * 0.25, r.top + r.height * 0.75],
        [r.left + r.width * 0.75, r.top + r.height * 0.75],
      ] as const;
    const onScreen = (x: number, y: number) =>
      x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight;

    const sel = 'button, a[href], input, select, textarea, [role="button"], [role="checkbox"]';
    const all = [...(main?.querySelectorAll(sel) ?? [])].filter(visible);
    const underHint: string[] = [];
    for (const e of all) {
      const r = e.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue;
      const byBox =
        hr && r.left < hr.right && r.right > hr.left && r.top < hr.bottom && r.bottom > hr.top;
      const byHit = points(r).some(([x, y]) => {
        if (!onScreen(x, y)) return false;
        const hit = document.elementFromPoint(x, y);
        return !!hit && !!hint?.contains(hit) && !e.contains(hit);
      });
      if (byBox || byHit) underHint.push(label(e));
    }

    // The named primary actions: each must be hit by its own pixels.
    const regexes = sources.map((s) => new RegExp(s));
    const primary = all.filter((e) => regexes.some((re) => re.test((e.textContent ?? '').trim())));
    const primaryResults = primary.map((e) => {
      const r = e.getBoundingClientRect();
      const bad = points(r).find(([x, y]) => {
        if (!onScreen(x, y)) return false;
        const hit = document.elementFromPoint(x, y);
        return !hit || !(e === hit || e.contains(hit));
      });
      return { name: label(e), ok: !bad };
    });

    // The arrow should point at the role pill.
    const pill = [...document.querySelectorAll('header button')].find((b) =>
      /^(Manager|Clerk|CFO)/.test((b.textContent ?? '').trim()),
    );
    const arrow = hint?.querySelector('span[aria-hidden]');
    const pr = pill?.getBoundingClientRect();
    const ar = arrow?.getBoundingClientRect();
    return {
      hint: box(hr),
      header: box(header?.getBoundingClientRect()),
      main: box(mr),
      checked: all.length,
      underHint,
      primary: primaryResults,
      inHeader: !!(hint && header?.contains(hint)),
      aboveMain: !!(hr && mr && hr.bottom <= mr.top + 0.5),
      inViewport: !!(hr && hr.left >= 0 && hr.right <= innerWidth),
      arrowOffPill: pr && ar ? Math.round(ar.left + ar.width / 2 - (pr.left + pr.width / 2)) : null,
    };
  }, patterns);
}

const ok = (m: Measure, hintOpen: boolean) =>
  hintOpen &&
  m.underHint.length === 0 &&
  m.primary.every((p) => p.ok) &&
  m.inHeader &&
  m.aboveMain &&
  m.inViewport &&
  m.arrowOffPill !== null &&
  Math.abs(m.arrowOffPill) <= 12;

const browser = await chromium.launch({ channel: 'chrome' });
let failures = 0;

for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.addInitScript(SEEDED);
  await page.goto(`${base}/queue`, { waitUntil: 'networkidle' });
  const first = await page.locator('a[href^="/queue/"]').first().getAttribute('href');
  const pages = [
    ['Live', '/live'],
    ['Queue', '/queue'],
    ['Review', first ?? '/queue'],
  ] as const;
  for (const [name, path] of pages) {
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const open = (await page.getByText(HINT).count()) > 0;
    const m = await measure(page, PRIMARY[name]);
    const good = ok(m, open);
    if (!good) failures++;
    const prim = m.primary.map((p) => `${p.ok ? 'ok' : 'COVERED'}:${p.name}`).join(', ');
    console.log(
      `${String(width).padStart(4)} ${name.padEnd(6)} hint ${open ? 'open' : 'MISSING'} ${JSON.stringify(m.hint)} header ${JSON.stringify(m.header)} main.y ${m.main?.y} | inHeader ${m.inHeader}, aboveMain ${m.aboveMain}, arrow ${m.arrowOffPill}px off the pill | checked ${m.checked}, under hint ${m.underHint.length}${good ? '' : '  <-- FAIL'}`,
    );
    console.log(`       primary: ${prim || '(none found)'}`);
    for (const u of m.underHint) console.log(`       UNDER THE HINT: ${u}`);
    if (width === 1440 || width === 1280)
      await page.screenshot({ path: join(out, `${name.toLowerCase()}-${width}.png`) });
  }
  await page.close();
}

// The role menu opens over the open hint; its options are clickable; picking one dismisses the hint.
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(SEEDED);
  await page.goto(`${base}/live`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Manager/ }).click();
  const clerk = page.getByRole('radio', { name: 'Clerk' });
  const hitClerk = await clerk.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (e === hit || e.contains(hit));
  });
  const hintVisibility = await page
    .getByText(HINT)
    .evaluate((e) => getComputedStyle(e.closest('[role=status]') as Element).visibility);
  await page.screenshot({ path: join(out, 'menu-open-1280.png') });
  console.log(
    `menu open over the hint: Clerk is hit by its own pixels ${hitClerk}; hint visibility ${hintVisibility}`,
  );
  if (!hitClerk || hintVisibility !== 'hidden') failures++;
  await clerk.click();
  const gone = (await page.getByText(HINT).count()) === 0;
  console.log(`picked Clerk: hint gone ${gone}`);
  if (!gone) failures++;
  await page.close();
}

// "Got it" and the tab's memory.
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(SEEDED);
  await page.goto(`${base}/live`, { waitUntil: 'networkidle' });
  const before = await page.locator('#main').evaluate((e) => e.getBoundingClientRect().y);
  await page.getByRole('button', { name: 'Got it' }).click();
  const gone = (await page.getByText(HINT).count()) === 0;
  const stored = await page.evaluate(() => sessionStorage.getItem('concord.roleHint.v1'));
  const after = await page.locator('#main').evaluate((e) => e.getBoundingClientRect().y);
  await page.reload({ waitUntil: 'networkidle' });
  const stays = (await page.getByText(HINT).count()) === 0;
  console.log(
    `Got it: gone ${gone}, stored ${stored}, stays gone after reload ${stays}; the page moved up from y=${Math.round(before)} to y=${Math.round(after)}`,
  );
  if (!gone || stored !== '1' || !stays) failures++;
  await page.close();
}

await browser.close();
console.log(failures === 0 ? 'OK: the hint covers nothing' : `FAILED: ${failures} problem(s)`);
process.exit(failures === 0 ? 0 : 1);
