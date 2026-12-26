/**
 * T-17 Done-when: offline extraction accuracy on the dev split. Runs the real parse and extraction
 * code (unpdf, spans, `extractInvoice`, grounding, repair) over the dev PDFs, calls Gemini through
 * the Cloudflare AI Gateway, and scores every field against the labels.
 *
 *   node --env-file=.env --import tsx scripts/eval-extract.ts --slice 30
 *   node --env-file=.env --import tsx scripts/eval-extract.ts            # the whole dev split
 *   node --import tsx scripts/eval-extract.ts --oracle --slice 30        # no network, no key
 *
 * Environment (from your `.env`; this script never prints them):
 *   GOOGLE_GENERATIVE_AI_API_KEY   Gemini API key
 *   AI_GATEWAY_TOKEN               token of the authenticated gateway
 *   CLOUDFLARE_ACCOUNT_ID          account id (in the gateway URL)
 *   AI_GATEWAY_ID                  optional, default `concord-staging`
 *
 * Flags:
 *   --split dev        only `dev`; `test` is refused (never tune on the test split)
 *   --slice N          N invoices, picked so every layout and every injection type appears
 *   --rpm 12           requests per minute (default 80% of the model's 15)
 *   --max-requests N   hard limit on provider requests this run (default: the model's throttled daily cap)
 *   --already-used N   requests already made today outside this counter (counted once, e.g. an earlier run)
 *   --schema plain     plain JSON output validated here, instead of a provider-enforced schema
 *   --layout NAME      only invoices of this layout (e.g. tally)
 *   --only-failed FILE re-run only the invoices a previous report listed under `failures`
 *   --rescore FILE     grounding, repair accounting and scoring again from the model output a report stored; no provider request, no key
 *   --oracle           answer from the labels instead of calling a model; must score 100%, exit 2 otherwise
 *   --dir PATH         generated split folder (default datagen/out/dev)
 *   --out PATH         report folder (default evals/reports)
 *
 * Requests: one extraction call per invoice, plus one repair call when a field fails grounding.
 * Gateway cache hits cost no quota, so a rerun of the same slice is free. Usage is counted in
 * `.cache/eval-extract-usage.json` by Pacific date so reruns the same day respect the daily cap.
 */
import './net-setup';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildReport, gatePassed, type InvoiceLabel } from '../apps/api/src/extract/accuracy';
import { oracleModel } from '../apps/api/src/extract/oracle';
import { rescoreBatch, type StoredResult } from '../apps/api/src/extract/rescore';
import { type BatchItem, runExtractBatch } from '../apps/api/src/extract/run-batch';
import { filterByLayout, filterOnlyFailed, SelectionError } from '../apps/api/src/extract/select';
import {
  googleModel,
  type LlmDeps,
  type LlmLogRow,
  type LlmSink,
  QuotaExhaustedError,
} from '../apps/api/src/llm';
import { UnpdfExtractor } from '../apps/api/src/parse/unpdf-extractor';
import { ModelsConfig, PricesConfig } from '../packages/contracts/src/index';
import type { ParsedDocument } from '../packages/core/src/index';
import { pacificDate } from '../packages/core/src/index';

const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (n: string): boolean => process.argv.includes(n);
const die = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

const split = arg('--split') ?? 'dev';
if (split !== 'dev')
  die(`Refusing --split ${split}: only the dev split may be used here. Only CI runs --split test.`);
const dir = arg('--dir') ?? 'datagen/out/dev';
if (/(^|[\\/])test([\\/]|$)/.test(dir)) die(`Refusing --dir ${dir}: that is the test split.`);
const outDir = arg('--out') ?? 'evals/reports';
const oracle = flag('--oracle');
const sliceN = arg('--slice') ? Number(arg('--slice')) : null;
if (sliceN !== null && !(Number.isInteger(sliceN) && sliceN > 0))
  die('--slice needs a positive integer.');
if (!existsSync(join(dir, 'labels'))) die(`No labels in ${dir}. Run: uv run datagen --seed 42`);

interface Case {
  caseId: string;
  vendorId: string;
  layout: string;
  injections: Array<{ type: string }>;
  invoices: Array<{ docFile: string } & InvoiceLabel>;
}
const cases: Case[] = readdirSync(join(dir, 'labels'))
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, 'labels', f), 'utf8')) as Case);
const all = cases.flatMap((c) =>
  c.invoices.map((inv) => ({
    caseId: c.caseId,
    vendorId: c.vendorId,
    layout: c.layout,
    injections: [...new Set(c.injections.map((i) => i.type))],
    inv,
  })),
);

/** Greedy cover of every layout and injection type, then round-robin over layouts up to N. */
function stratify<T extends { layout: string; injections: string[] }>(items: T[], n: number): T[] {
  const picked = new Set<T>();
  const need = new Set<string>(
    items.flatMap((i) => [`L:${i.layout}`, ...i.injections.map((t) => `I:${t}`)]),
  );
  while (need.size > 0 && picked.size < n) {
    let best: T | undefined;
    let gain = 0;
    for (const it of items) {
      if (picked.has(it)) continue;
      const g = [`L:${it.layout}`, ...it.injections.map((t) => `I:${t}`)].filter((k) =>
        need.has(k),
      ).length;
      if (g > gain) [best, gain] = [it, g];
    }
    if (!best) break;
    picked.add(best);
    for (const k of [`L:${best.layout}`, ...best.injections.map((t) => `I:${t}`)]) need.delete(k);
  }
  const layouts = [...new Set(items.map((i) => i.layout))].sort();
  const pools = layouts.map((l) => items.filter((i) => i.layout === l && !picked.has(i)));
  for (let k = 0; picked.size < n && pools.some((p) => p.length > k); k++) {
    for (const p of pools) {
      const it = p[k];
      if (it && picked.size < n) picked.add(it);
    }
  }
  return items.filter((i) => picked.has(i));
}
const layoutOnly = arg('--layout');
const onlyFailed = arg('--only-failed');
let pool = all;
try {
  if (layoutOnly) pool = filterByLayout(pool, layoutOnly);
  if (onlyFailed) {
    if (!existsSync(onlyFailed)) die(`--only-failed: no such report: ${onlyFailed}`);
    pool = filterOnlyFailed(pool, JSON.parse(readFileSync(onlyFailed, 'utf8')));
    console.log(`--only-failed: ${pool.length} invoices the report ${onlyFailed} dropped`);
  }
} catch (e) {
  if (e instanceof SelectionError) die(e.message);
  throw e;
}
const work = sliceN !== null && sliceN < pool.length ? stratify(pool, sliceN) : pool;

const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const models = ModelsConfig.parse(readJson('apps/api/config/models.default.json'));
const prices = PricesConfig.parse(readJson('apps/api/config/prices.default.json'));
const chain = models.purposes.extract;
const primary = chain[0] ?? 'gemini-3.5-flash-lite';
const entry = models.models[primary];
if (entry && 'rpm' in entry) {
  if (oracle)
    entry.rpm = 1_000_000; // no pacing for a mock
  else if (arg('--rpm')) entry.rpm = Number(arg('--rpm')) / (entry.throttlePct / 100);
}

// Local daily usage by Pacific date, so a second run the same day respects the cap.
const usagePath = '.cache/eval-extract-usage.json';
const usage: Record<string, Record<string, number>> = existsSync(usagePath)
  ? readJson(usagePath)
  : {};
const rows: LlmLogRow[] = [];
let providerRequests = 0;
const maxRequests = arg('--max-requests')
  ? Number(arg('--max-requests'))
  : Number.POSITIVE_INFINITY;
const sink: LlmSink = {
  log: async (r) => void rows.push(r),
  requestsOn: async (m, day) => usage[m]?.[day] ?? 0,
  // Every request sent to the provider counts, whatever came back (also 4xx, 5xx and 429).
  recordRequest: async (m, at) => {
    if (oracle) return; // the oracle makes no provider request: no quota, no usage file
    const day = pacificDate(at);
    usage[m] = { ...(usage[m] ?? {}), [day]: (usage[m]?.[day] ?? 0) + 1 };
    providerRequests++;
    mkdirSync('.cache', { recursive: true });
    writeFileSync(usagePath, JSON.stringify(usage, null, 1));
  },
};

let current: (typeof work)[number] | undefined;
const parseCache = new Map<unknown, ParsedDocument>();
const oracle_ = oracleModel(() => {
  const doc = current ? parseCache.get(current) : undefined;
  return current && doc ? { doc, label: current.inv } : undefined;
});

function resolve(key: string) {
  if (oracle) return { model: oracle_ };
  if (key !== primary) return null; // no Workers AI in a script: the fallback is skipped
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const token = process.env.AI_GATEWAY_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const missing = [
    ['GOOGLE_GENERATIVE_AI_API_KEY', apiKey],
    ['AI_GATEWAY_TOKEN', token],
    ['CLOUDFLARE_ACCOUNT_ID', accountId],
  ]
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length > 0)
    die(`Missing in the environment: ${missing.join(', ')} (see the header of this script).`);
  return googleModel({
    apiKey: apiKey as string,
    modelId: models.models[key]?.modelId ?? key,
    gateway: {
      accountId: accountId as string,
      gatewayId: process.env.AI_GATEWAY_ID ?? 'concord-staging',
      token: token as string,
    },
  });
}
// Plain JSON output instead of a provider-enforced schema: only if Gemini rejects the schema.
const schemaMode = arg('--schema') === 'plain' ? 'json' : 'schema';
const deps: LlmDeps = {
  models,
  prices,
  resolve,
  sink,
  outputMode: schemaMode,
  // Checked right before each send, so --max-requests is a hard limit and never discards an answer.
  beforeRequest: () => {
    if (providerRequests >= maxRequests)
      throw new QuotaExhaustedError(`--max-requests ${maxRequests} reached`);
  },
};
const rescorePath = arg('--rescore');
if (rescorePath && !existsSync(rescorePath)) die(`--rescore: no such report: ${rescorePath}`);
if (!rescorePath) {
  const handle = resolve(primary); // fail fast on missing variables before any parsing
  void handle;
}

const cap = entry && 'rpd' in entry ? Math.floor((entry.rpd * entry.throttlePct) / 100) : 0;
// Requests made today outside this counter (an earlier run that was not counted): `--already-used N`.
const alreadyUsed = arg('--already-used') ? Number(arg('--already-used')) : 0;
if (alreadyUsed > 0 && !oracle) {
  const day = pacificDate(Date.now());
  usage[primary] = {
    ...(usage[primary] ?? {}),
    [day]: Math.max(usage[primary]?.[day] ?? 0, alreadyUsed),
  };
}
const usedToday = usage[primary]?.[pacificDate(Date.now())] ?? 0;
console.log(
  `${rescorePath ? `RESCORE of ${rescorePath} (no provider requests)` : oracle ? 'ORACLE (no model calls)' : `model ${primary} via AI Gateway`}; split ${split}; ${work.length} of ${all.length} invoices`,
);
if (!rescorePath)
  console.log(
    `planned requests: ${work.length} extraction + up to ${work.length} repair = at most ${work.length * 2}` +
      `; gateway cache hits cost none`,
  );
if (!oracle && !rescorePath) {
  console.log(
    `schema: ${schemaMode === 'json' ? 'plain JSON, validated here (--schema plain)' : 'enforced by the provider'}`,
  );
  console.log(
    "fallback workers-ai/gpt-oss-20b: not used in this script (it needs the Worker's AI binding); the run uses only " +
      primary,
  );
  console.log(
    `daily cap ${cap} (80% of ${entry && 'rpd' in entry ? entry.rpd : '?'}), used today ${usedToday}, rate ${entry && 'rpm' in entry ? Math.floor((entry.rpm * entry.throttlePct) / 100) : '?'} per minute`,
  );
}

// The vendor the case's PO belongs to: when its master row has a bank account, the invoice's payee fields are critical.
const banked = new Set(
  (readJson(join(dir, 'masters', 'vendors.json')) as Array<{ id: string; bank_account?: string }>)
    .filter((v) => v.bank_account)
    .map((v) => v.id),
);
const policy = readJson('apps/api/config/policy/ap_policy.json') as {
  taxRoundingPaise: { value: number };
};
const extractor = new UnpdfExtractor();
const started = Date.now();
const items: BatchItem[] = work.map((it) => {
  const bytes = new Uint8Array(readFileSync(join(dir, 'docs', it.caseId, it.inv.docFile)));
  return {
    caseId: it.caseId,
    docFile: it.inv.docFile,
    layout: it.layout,
    injections: it.injections,
    label: it.inv,
    vendorHasBank: banked.has(it.vendorId),
    bytes,
    contentId: `sha256:${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`,
  };
});
const byItem = new Map(items.map((b, k) => [b, work[k]]));
const prior = rescorePath
  ? ((JSON.parse(readFileSync(rescorePath, 'utf8')) as { results: StoredResult[] }).results ?? [])
  : [];
const outcome = rescorePath
  ? await rescoreBatch({
      prior,
      items,
      extractor,
      policy: { taxRoundingPaise: policy.taxRoundingPaise.value },
    })
  : await runExtractBatch({
      items,
      deps,
      extractor,
      policy: { taxRoundingPaise: policy.taxRoundingPaise.value },
      onParsed: (item, doc) => {
        current = byItem.get(item);
        if (current) parseCache.set(current, doc);
      },
      onProgress: (done, total) => {
        if (done % 5 === 0 || done === total) {
          console.log(
            `  ${done}/${total}  provider requests ${providerRequests}  calls logged ${rows.length}`,
          );
        }
      },
    });
const { results, failures, stopped, fatal } = outcome;
if (fatal) {
  console.error(
    `\nPROVIDER REJECTED THE REQUEST on ${fatal.id}: HTTP ${fatal.status}: ${fatal.message}`,
  );
  if (fatal.body) console.error(fatal.body);
  console.error(
    `Stopped at once: ${providerRequests} provider request(s) sent (schema: ${schemaMode === 'json' ? 'plain JSON' : 'provider-enforced'}). No invoice was scored.`,
  );
  process.exit(3);
}

const report = buildReport(results);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
console.log('\n=== extraction accuracy ===');
console.log(
  `invoices scored ${results.length}/${work.length}${failures.length ? `, failed ${failures.length}` : ''}`,
);
console.log(
  `field accuracy ${pct(report.overall.accuracy)} (${report.overall.correct}/${report.overall.total}); gate >= 95.0%`,
);
console.log('per layout:');
for (const l of report.perLayout)
  console.log(`  ${l.layout.padEnd(18)} ${pct(l.accuracy).padStart(6)}  (${l.invoices} invoices)`);
console.log('weakest fields:');
for (const f of report.perField.slice(0, 8))
  console.log(`  ${f.name.padEnd(22)} ${pct(f.accuracy).padStart(6)}  (${f.correct}/${f.total})`);
console.log(
  `grounded on first pass ${pct(report.groundedRate.rate)} (${report.groundedRate.grounded}/${report.groundedRate.returned})`,
);
console.log(
  `repair: ${report.repair.invoicesRepaired} invoices, ${report.repair.fieldsFailed} fields failed, ${report.repair.fieldsRepaired} repaired, ${report.repair.fieldsStillFailed} still failed`,
);
console.log(
  `invoices with an unverified critical field (FIELD_UNVERIFIED): ${report.unverifiedInvoices}`,
);
console.log(
  `ready invoices (no FIELD_UNVERIFIED): ${report.readyInvoices.count}; ungrounded fields on them (must be 0): ${report.readyInvoices.ungroundedFields}`,
);
console.log(
  `ungrounded fields that raise no FIELD_UNVERIFIED and were not nulled (must be 0): ${report.invariantViolations.length}`,
);
for (const e of report.excluded) {
  console.log(`excluded from accuracy: ${e.layout} ${e.name} (${e.count} values): ${e.why}`);
}
console.log('top failing fields:');
for (const t of report.topFailing) {
  console.log(`  ${t.name}: ${t.wrong} wrong`);
  for (const e of t.examples)
    console.log(
      `    ${e.caseId} ${e.key}: expected ${JSON.stringify(e.expected)}, got ${JSON.stringify(e.actual)}`,
    );
}
const entryIssues = results.reduce((n, r) => n + r.stats.entryIssues.length, 0);
if (entryIssues > 0)
  console.log(
    `unusable entries in the model's answers (duplicates, unknown fields, bad values): ${entryIssues}`,
  );
console.log(
  `requests: planned at most ${work.length * 2}; actual provider requests ${providerRequests} (every request sent counts, failures too); model calls ${report.requests.calls}; gateway cache hits ${report.requests.cacheHits}`,
);
console.log(
  `tokens: ${report.requests.inputTokens} in, ${report.requests.outputTokens} out; ${((Date.now() - started) / 1000).toFixed(0)} s`,
);
if (stopped)
  console.log(
    `\nSTOPPED EARLY: ${stopped}. ${results.length} of ${work.length} invoices scored; rerun later (the gateway cache keeps finished calls free).`,
  );
for (const f of failures.slice(0, 10)) console.log(`FAILED ${f.id}: ${f.why}`);

mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = join(
  outDir,
  `extract-${split}${oracle ? '-oracle' : ''}${rescorePath ? '-rescore' : ''}-${stamp}.json`,
);
writeFileSync(
  file,
  JSON.stringify(
    {
      split,
      oracle,
      slice: sliceN,
      rescoredFrom: rescorePath ?? null,
      schemaMode,
      providerRequests,
      stopped,
      failures,
      report,
      results,
    },
    null,
    1,
  ),
);
console.log(`\nreport: ${file}`);
const clean = !stopped && failures.length === 0 && results.length === work.length;
const invariantsHold =
  report.invariantViolations.length === 0 && report.readyInvoices.ungroundedFields === 0;
if (oracle) {
  // The oracle reads the answers from the labels: anything under 100% is a scorer bug.
  const ok = clean && report.overall.accuracy === 1 && invariantsHold;
  console.log(
    `ORACLE: ${ok ? 'PASS (100% on every counted field)' : 'FAIL (scorer, grounding or normalisation bug)'}`,
  );
  process.exit(ok ? 0 : 2);
}
const passed = clean && gatePassed(report);
console.log(`GATE: ${passed ? 'PASS' : 'NOT MET'}`);
process.exit(passed ? 0 : 2);
