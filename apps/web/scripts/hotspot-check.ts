/** Real Chrome: hotspot callouts open on hover and focus, and a click changes nothing.  node --import tsx scripts/hotspot-check.ts --base <url> */
import { chromium } from 'playwright';

const base = process.argv[process.argv.indexOf('--base') + 1] ?? 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const requests: string[] = [];
page.on('request', (r) => r.url().includes('/v1/') && requests.push(r.url()));
await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForTimeout(1000);
for (const name of ['3-way match', 'How a rupee is checked', 'Eval gate']) {
  const spot = page.getByRole('group', { name });
  const callout = page.locator(`#${await spot.getAttribute('aria-describedby')}`);
  const opacity = () => callout.evaluate((e) => getComputedStyle(e).opacity);
  const before = await opacity();
  await spot.hover();
  await page.waitForTimeout(400);
  const hover = await opacity();
  await spot.click();
  await page.waitForTimeout(300);
  await page.mouse.move(700, 800);
  await page.waitForTimeout(300);
  await spot.focus();
  await page.waitForTimeout(400);
  const focus = await opacity();
  console.log(name.padEnd(24), {
    before,
    hover,
    focus,
    url: page.url().replace(base, ''),
    dialogs: await page.getByRole('dialog').count(),
  });
}
console.log('requests to /v1 after clicks:', requests.length);
await browser.close();
