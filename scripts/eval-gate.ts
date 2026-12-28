/**
 * T-25 PR gate, free and deterministic: no key, zero provider requests.
 *
 *   node --import tsx scripts/eval-gate.ts [--baseline evals/baseline/dev.json] [--comment-file F]
 *   node --import tsx scripts/eval-gate.ts --write-baseline        # refresh evals/baseline/dev.json
 *
 * Re-scores the committed raw model output of the full dev run (`evals/baseline/dev-raw.json`)
 * with today's code (grounding, repair, validation) via `eval-extract --rescore`, runs the values
 * through the rules and routing via `downstream-check`, and compares the metrics with the committed
 * baseline. Exit 1 when any metric is worse by more than 2 points, false approvals rise or are
 * not 0, or a PRD gate fails. Needs the generated dev split (`uv run datagen --seed 42`).
 */
import './net-setup';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (n: string) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const RAW = 'evals/baseline/dev-raw.json';
const BASELINE = arg('--baseline') ?? 'evals/baseline/dev.json';
const MAX_DROP = 0.02;

const tmp = mkdtempSync(join(tmpdir(), 'eval-gate-'));
const run = (script: string, args: string[]): string[] => {
  // A script exits non-zero for a missed gate or a false approval; the metrics below carry that.
  try {
    return execFileSync('node', ['--import', 'tsx', script, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    }).split('\n');
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? '').split('\n');
  }
};
const newest = (dir: string, prefix: string) => {
  const f = readdirSync(dir)
    .filter((n) => n.startsWith(prefix))
    .sort()
    .at(-1);
  if (!f) throw new Error(`no ${prefix} report in ${dir}`);
  return join(dir, f);
};

run('scripts/eval-extract.ts', ['--rescore', RAW, '--out', tmp]);
const ext = JSON.parse(readFileSync(newest(tmp, 'extract-dev-rescore'), 'utf8')).report;
run('scripts/downstream-check.ts', ['--report', newest(tmp, 'extract-dev-rescore'), '--out', tmp]);
const ds = JSON.parse(readFileSync(newest(tmp, 'downstream-'), 'utf8')).summary;

type Code = { code: string; tp: number; fp: number; fn: number; precision: number; recall: number };
const codes = ds.perCode as Code[];
const sum = (k: 'tp' | 'fp' | 'fn') => codes.reduce((a, c) => a + c[k], 0);
const ratio = (a: number, b: number) => (b === 0 ? 1 : a / b);
const metrics = {
  field_accuracy: ext.overall.accuracy as number,
  grounded_rate: ext.groundedRate.rate as number,
  route_accuracy: ratio(ds.routeCorrect, ds.invoices),
  exception_recall: ratio(sum('tp'), sum('tp') + sum('fn')),
  exception_precision: ratio(sum('tp'), sum('tp') + sum('fp')),
  min_recall_by_code: Math.min(...codes.map((c) => c.recall)),
  min_precision_by_code: Math.min(...codes.map((c) => c.precision)),
};
const counts = {
  false_approvals: ds.falseApprovals.length as number,
  ready_ungrounded_fields: ext.readyInvoices.ungroundedFields as number,
};
// The PRD gates this offline path can score (line_match_f1 needs the pipeline, so the real run).
const gates: Record<string, boolean> = {
  false_approvals: counts.false_approvals === 0,
  ready_ungrounded_fields: counts.ready_ungrounded_fields === 0,
  exception_recall: metrics.exception_recall >= 0.95,
  min_recall_by_code: metrics.min_recall_by_code >= 0.85,
  exception_precision: metrics.exception_precision >= 0.85,
  field_accuracy: metrics.field_accuracy >= 0.97,
};
// Policy retrieval (recall@3 on 30 labelled questions) is measured against Vectorize, which CI cannot
// reach, so the committed measurement is carried into the baseline and compared like a metric.
const rag = JSON.parse(readFileSync('evals/baseline/policy-recall.json', 'utf8')) as {
  recallAt3: number;
  questions: number;
};
const policyRag = {
  recallAt3: rag.recallAt3,
  questions: rag.questions,
  source: 'evals/baseline/policy-recall.json',
};
const now = { invoices: ds.invoices as number, metrics, counts, gates, policyRag };

if (process.argv.includes('--write-baseline')) {
  writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`);
  console.log(`wrote ${BASELINE}`);
  process.exit(0);
}

const base = JSON.parse(readFileSync(BASELINE, 'utf8')) as typeof now;
const problems: string[] = [];
const rows = ['| Metric | Now | main | Change | Gate |', '| --- | --- | --- | --- | --- |'];
for (const [name, v] of Object.entries(metrics) as [keyof typeof metrics, number][]) {
  const was = base.metrics[name];
  const drop = was - v;
  const bad = drop > MAX_DROP + 1e-12;
  if (bad) problems.push(`${name} fell ${(drop * 100).toFixed(1)} points`);
  const g = gates[name];
  rows.push(
    `| ${name} | ${v.toFixed(3)} | ${was.toFixed(3)} | ${((v - was) * 100).toFixed(1)} pts${bad ? ' **REGRESSION**' : ''} | ${g === undefined ? '' : g ? 'pass' : 'FAIL'} |`,
  );
}
{
  const was = base.policyRag?.recallAt3;
  const bad = was !== undefined && was - policyRag.recallAt3 > MAX_DROP + 1e-12;
  if (bad)
    problems.push(`policy recall@3 fell ${((was - policyRag.recallAt3) * 100).toFixed(1)} points`);
  rows.push(
    `| policy_recall_at_3 (committed, ${policyRag.questions} questions) | ${policyRag.recallAt3.toFixed(3)} | ${was === undefined ? 'n/a' : was.toFixed(3)} | ${was === undefined ? '' : `${((policyRag.recallAt3 - was) * 100).toFixed(1)} pts`}${bad ? ' **REGRESSION**' : ''} |  |`,
  );
}
for (const [name, v] of Object.entries(counts) as [keyof typeof counts, number][]) {
  const was = base.counts[name];
  if (name === 'false_approvals' && v > was)
    problems.push(`false approvals rose from ${was} to ${v}`);
  rows.push(
    `| ${name} | ${v} | ${was} | ${v - was >= 0 ? '+' : ''}${v - was} | ${gates[name] ? 'pass' : 'FAIL'} |`,
  );
}
for (const [g, ok] of Object.entries(gates)) if (!ok) problems.push(`PRD gate failed: ${g}`);
const worst = codes.filter((c) => c.recall < 1 || c.precision < 1).map((c) => c.code);
const text = `<!-- concord-eval -->\n### Eval gate: ${problems.length ? 'blocked' : 'passed'}\n\nSynthetic data, dev split, ${now.invoices} invoices, re-scored from the committed raw model output (no model call). A drop of more than 2 points, any rise in false approvals, or a failed gate blocks.\n\n${rows.join('\n')}\n${problems.length ? `\n${problems.map((p) => `- ${p}`).join('\n')}\n` : ''}${worst.length ? `\nCodes below 100%: ${worst.join(', ')}\n` : ''}`;
console.log(text);
const out = arg('--comment-file');
if (out) writeFileSync(out, text);
process.exit(problems.length ? 1 : 0);
