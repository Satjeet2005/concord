/**
 * Finding F1: how much CPU does the parse step burn per layout? Measures the main thread's CPU time
 * (process.threadCpuUsage) for the PDF steps the Worker will run: open with unpdf, read the text
 * items of every page, build spans. The largest dev invoice of each layout is the sample.
 *
 *   node --import tsx scripts/measure-parse-cpu.ts [--dir datagen/out/dev] [--runs 5] [--extractor custom|unpdf]
 *
 * "cold" is a fresh process (a new Worker isolate also starts cold), once per run, median of
 * `--runs`; "warm" is the median of 30 repeats after 5 warm-ups in one process. Node is a proxy for
 * workerd (same V8, no Spectre timer freeze); the real per-step CPU shows in `wrangler tail` as
 * `cpuTime` once the parse step is deployed.
 */
import './net-setup';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const arg = (n: string, d: string) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? (process.argv[i + 1] ?? d) : d;
};

const ms = (a: { user: number; system: number }, b: { user: number; system: number }) =>
  (b.user + b.system - a.user - a.system) / 1000;

async function child(file: string, which: string): Promise<void> {
  const t0 = process.threadCpuUsage();
  const { getDocumentProxy } = await import('unpdf');
  const { buildSpans } = await import('../packages/core/src/spans');
  const { CustomExtractor } = await import('../apps/api/src/parse/custom-extractor');
  const custom = new CustomExtractor();
  const t1 = process.threadCpuUsage();
  const bytes = new Uint8Array(readFileSync(file));

  const once = async () => {
    // pdf.js takes ownership of the buffer, so each parse gets a copy (the Worker reads a fresh one from D1).
    const copy = bytes.slice();
    const a = process.threadCpuUsage();
    if (which === 'custom') {
      const pages = await custom.extract(copy);
      const c = process.threadCpuUsage();
      const doc = buildSpans('d', pages);
      const d = process.threadCpuUsage();
      return {
        open: 0,
        text: ms(a, c),
        build: ms(c, d),
        total: ms(a, d),
        pages: pages.length,
        spans: doc.spans.length,
      };
    }
    const pdf = await getDocumentProxy(copy);
    const b = process.threadCpuUsage();
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      pages.push({
        width: vp.width,
        height: vp.height,
        items: tc.items.filter((i): i is typeof i & { str: string } => 'str' in i) as never[],
      });
    }
    const c = process.threadCpuUsage();
    const doc = buildSpans('d', pages);
    const d = process.threadCpuUsage();
    return {
      open: ms(a, b),
      text: ms(b, c),
      build: ms(c, d),
      total: ms(a, d),
      pages: pdf.numPages,
      spans: doc.spans.length,
    };
  };

  const first = await once();
  const warmups = Number(process.env.WARMUPS ?? 5);
  const repeats = Number(process.env.REPEATS ?? 30);
  for (let i = 0; i < warmups; i++) await once();
  const totals: number[] = [];
  for (let i = 0; i < repeats; i++) totals.push((await once()).total);
  totals.sort((x, y) => x - y);
  console.log(
    JSON.stringify({
      moduleLoad: ms(t0, t1),
      first,
      warmMedian: totals[Math.floor(totals.length / 2)],
      warmMax: totals[totals.length - 1],
    }),
  );
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const f1 = (n: number) => n.toFixed(1);

if (process.argv[2] === '--child') {
  await child(process.argv[3] ?? '', process.argv[4] ?? 'unpdf');
} else {
  const dir = arg('--dir', 'datagen/out/dev');
  const runs = Number(arg('--runs', '5'));
  const which = arg('--extractor', 'unpdf'); // custom | unpdf
  const biggest = new Map<string, { size: number; path: string }>();
  for (const f of readdirSync(join(dir, 'labels')).filter((x) => x.endsWith('.json'))) {
    const label = JSON.parse(readFileSync(join(dir, 'labels', f), 'utf8')) as {
      caseId: string;
      layout: string;
      invoices: Array<{ docFile: string }>;
    };
    for (const inv of label.invoices) {
      const path = join(dir, 'docs', label.caseId, inv.docFile);
      if (!existsSync(path)) continue;
      const size = statSync(path).size;
      if (size > (biggest.get(label.layout)?.size ?? 0)) biggest.set(label.layout, { size, path });
    }
  }
  console.log(
    `Node ${process.version}; extractor ${which}; main-thread CPU in ms; ${runs} fresh processes per layout`,
  );
  console.log(
    'layout          bytes  pg spans | cold: open  text build total (+load) | warm median  max',
  );
  for (const [layout, { size, path }] of [...biggest].sort()) {
    const cold = [];
    for (let i = 0; i < runs; i++) {
      const r = spawnSync(
        process.execPath,
        [...process.execArgv, process.argv[1] ?? '', '--child', path, which],
        {
          encoding: 'utf8',
          env: { ...process.env, WARMUPS: '5', REPEATS: '30' },
        },
      );
      if (r.status !== 0) throw new Error(`child failed: ${r.stderr}`);
      cold.push(JSON.parse(r.stdout));
    }
    const m = (k: 'open' | 'text' | 'build' | 'total') => median(cold.map((c) => c.first[k]));
    console.log(
      `${layout.padEnd(15)} ${String(size).padStart(6)} ${String(cold[0].first.pages).padStart(3)} ${String(cold[0].first.spans).padStart(5)} |` +
        `       ${f1(m('open')).padStart(5)} ${f1(m('text')).padStart(5)} ${f1(m('build')).padStart(5)} ${f1(m('total')).padStart(5)} (+${f1(median(cold.map((c) => c.moduleLoad)))}) |` +
        ` ${f1(median(cold.map((c) => c.warmMedian))).padStart(11)} ${f1(Math.max(...cold.map((c) => c.warmMax))).padStart(5)}`,
    );
  }
}
