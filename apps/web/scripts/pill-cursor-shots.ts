/**
 * Drives the landing page in a real Chrome (animations on) and records what the cursor does over each
 * data-cursor element, with screenshots:  node --import tsx scripts/pill-cursor-shots.ts [--base url]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.argv.includes('--base')
  ? (process.argv[process.argv.indexOf('--base') + 1] ?? 'http://localhost:5173')
  : 'http://localhost:5173';
const out = new URL('../../../docs/design/screenshots/pill-cursor', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);

const cursor = page.getByTestId('cursor');
const read = async () => ({
  kind: await cursor.getAttribute('data-kind'),
  label: await page.getByTestId('cursor-label').textContent(),
  size: await cursor.evaluate(
    (e) =>
      `${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`,
  ),
  radius: await cursor.evaluate((e) => getComputedStyle(e).borderTopLeftRadius),
  pe: await cursor.evaluate((e) => getComputedStyle(e).pointerEvents),
});

await page.mouse.move(720, 450, { steps: 8 });
await page.waitForTimeout(500);
console.log('lens      ', JSON.stringify(await read()));
await page.screenshot({ path: join(out, '0-lens.png') });

const targets: [string, string][] = [
  ['Home', 'button[data-cursor="Home"]'],
  ['Preview', 'button[data-cursor="Preview"]'],
  ['3-Way', 'button[data-cursor="3-Way"]'],
  ['Index', 'button[data-cursor="Index"]'],
];
for (const [name, sel] of targets) {
  const box = await page.locator(sel).boundingBox();
  if (!box) throw new Error(`${name}: not visible`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.waitForTimeout(700);
  console.log(name.padEnd(10), JSON.stringify(await read()));
  await page.screenshot({
    path: join(out, `pill-${name.toLowerCase()}.png`),
    clip: { x: Math.max(0, box.x - 160), y: Math.max(0, box.y - 60), width: 420, height: 160 },
  });
}
await page.mouse.move(720, 450, { steps: 12 });
await page.waitForTimeout(700);
console.log('back      ', JSON.stringify(await read()));

// A click goes through the pill: the button under it still opens the index.
const idx = await page.locator('button[data-cursor="Index"]').boundingBox();
if (idx) {
  await page.mouse.move(idx.x + idx.width / 2, idx.y + idx.height / 2, { steps: 6 });
  await page.mouse.click(idx.x + idx.width / 2, idx.y + idx.height / 2);
  await page.waitForTimeout(400);
  console.log(
    'index dialog opened by click:',
    await page.getByRole('dialog', { name: 'Screens' }).isVisible(),
  );
  const close = await page.locator('button[data-cursor="Close"]').boundingBox();
  if (close) {
    await page.mouse.move(close.x + close.width / 2, close.y + close.height / 2, { steps: 10 });
    await page.waitForTimeout(700);
    console.log('Close     ', JSON.stringify(await read()));
    await page.screenshot({
      path: join(out, 'pill-close.png'),
      clip: {
        x: Math.max(0, close.x - 200),
        y: Math.max(0, close.y - 40),
        width: 440,
        height: 120,
      },
    });
  }
}
await browser.close();
