/**
 * T-17b: what the rules and routing do with the values an extraction run produced (never the
 * labels), on the dev split. No network, no key.
 *
 *   node --import tsx scripts/downstream-check.ts --report evals/reports/extract-dev-....json
 *   node --import tsx scripts/downstream-check.ts --report FILE --simulate-payee
 *
 * Reads the values from each result's `extracted` (reports from T-17b on) or, for an older
 * report, from the `actual` of its scored fields (every counted field; fields a layout does not
 * print are not scored and read as null). `--simulate-payee` applies the payee-critical rule to
 * an older report: a null bank account or IFSC then counts as unverified.
 * Prints route accuracy, per-code precision and recall, and FALSE APPROVALS (must be 0); exits 2
 * when there is one.
 */
import './net-setup';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  analyse,
  type Extracted,
  type Fixture,
  summarise,
} from '../apps/api/src/extract/downstream';
import type { EvalPolicy, RoutePolicy } from '../packages/core/src/index';

const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const reportPath = arg('--report'); // one or more files, comma separated; a later file wins for the same invoice
if (!reportPath) {
  console.error('Usage: downstream-check.ts --report FILE [--simulate-payee] [--out DIR]');
  process.exit(1);
}
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
type Result = {
  caseId: string;
  docFile: string;
  unverified: string[];
  scores: Array<{ key: string; actual: string | number | null }>;
  extracted?: Array<{ key: string; norm: string | number | null }>;
};
const reportResults = new Map<string, Result>();
for (const f of reportPath.split(',')) {
  for (const r of (readJson(f) as { results: Result[] }).results)
    reportResults.set(`${r.caseId}/${r.docFile}`, r);
}
const report = { results: [...reportResults.values()] };
const simulatePayee = process.argv.includes('--simulate-payee');
const fixture = readJson('packages/core/test/fixtures/evaluate-dev.json') as Fixture;
const policy = readJson('apps/api/config/policy/ap_policy.json');
const evalPolicy: EvalPolicy = {
  priceTolerancePct: policy.priceTolerancePct.value,
  qtyOverReceivedMilli: policy.qtyOverReceivedMilli.value,
  taxRoundingPaise: policy.taxRoundingPaise.value,
  duplicateWindowDays: policy.duplicateWindowDays.value,
};
const routePolicy = {
  approvalMatrix: policy.approvalMatrix,
  bankChangeMinRole: policy.bankChangeMinRole,
  autoApproveBelowPaise: policy.autoApproveBelowPaise,
  receiptHoldDays: policy.receiptHoldDays,
} as RoutePolicy;

const extracted = new Map<string, { values: Extracted; unverified: readonly string[] }>();
for (const r of report.results) {
  const values = new Map<string, string | number | null>(
    r.extracted ? r.extracted.map((f) => [f.key, f.norm]) : r.scores.map((s) => [s.key, s.actual]),
  );
  const unverified = [...r.unverified];
  if (simulatePayee) {
    for (const k of ['header.bankAccount', 'header.ifsc'])
      if ((values.get(k) ?? null) === null && !unverified.includes(k)) unverified.push(k);
  }
  extracted.set(`${r.caseId}/${r.docFile}`, { values, unverified });
}

const { outcomes, missing } = analyse({ fixture, extracted, policy: evalPolicy, routePolicy });
const s = summarise(outcomes);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
console.log(
  `${reportPath}${simulatePayee ? ' (payee rule simulated)' : ''}\ninvoices ${s.invoices}${missing.length ? `, missing from the report ${missing.length}` : ''}`,
);
console.log(`route accuracy ${pct(s.routeCorrect / s.invoices)} (${s.routeCorrect}/${s.invoices})`);
console.log(`FALSE APPROVALS (must be 0): ${s.falseApprovals.length}`);
for (const o of s.falseApprovals)
  console.log(
    `  ${o.caseId}/${o.id}: want ${o.expectedRoute}, got ${o.gotRoute}; missed ${o.expected.filter((e) => !o.got.includes(e))}`,
  );
console.log(`false alarms (clean invoice sent to a person): ${s.falseAlarms.length}`);
for (const o of s.falseAlarms)
  console.log(
    `  ${o.caseId}/${o.id}: got ${o.gotRoute}; extra ${o.got.filter((e) => !o.expected.includes(e))}; unverified ${o.flagged}`,
  );
console.log(
  `payee reviews (clean invoice, null bank account or IFSC, sent to review: correct behaviour, not a false alarm): ${s.payeeReviews.length}`,
);
for (const o of s.payeeReviews) console.log(`  ${o.caseId}/${o.id}: unverified ${o.flagged}`);
console.log(`other misroutes: ${s.otherMisroutes.length}`);
for (const o of s.otherMisroutes)
  console.log(`  ${o.caseId}/${o.id}: want ${o.expectedRoute}, got ${o.gotRoute}`);
console.log(`invoices with a FIELD_UNVERIFIED flag: ${s.withFieldUnverified}`);
console.log('exception codes (labelled vs raised by the rules from extracted values):');
for (const c of s.perCode)
  console.log(
    `  ${c.code.padEnd(18)} precision ${pct(c.precision).padStart(6)}  recall ${pct(c.recall).padStart(6)}  (tp ${c.tp}, fp ${c.fp}, fn ${c.fn})`,
  );
const outDir = arg('--out') ?? 'evals/reports';
mkdirSync(outDir, { recursive: true });
const file = join(outDir, `downstream-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(
  file,
  JSON.stringify({ source: reportPath, simulatePayee, missing, summary: s }, null, 1),
);
console.log(`\nreport: ${file}`);
process.exit(s.falseApprovals.length > 0 ? 2 : 0);
