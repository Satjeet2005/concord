/**
 * Writes the SQL that puts the four headline eval runs into `eval_runs` and `eval_case_results`
 * (decision 0049), from the reports committed to the repo. It prints a summary and writes the SQL to
 * the file given; it never touches a database. Inserts only, `OR IGNORE`, deterministic ids.
 *
 *   pnpm tsx scripts/backfill-eval-runs.ts <out.sql>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backfillSql, buildHeadlineRuns } from '../apps/api/src/evals/backfill.ts';

const out = process.argv[2];
if (!out) {
  console.error('usage: backfill-eval-runs.ts <out.sql>');
  process.exit(1);
}
const root = join(import.meta.dirname, '..');
const runs = buildHeadlineRuns((p) => readFileSync(join(root, p), 'utf8'));
writeFileSync(out, `${backfillSql(runs).join('\n')}\n`);
for (const r of runs) {
  const m = (n: string) => r.metrics.find((x) => x.name === n)?.value;
  console.log(
    `${r.id}  ${r.kind}  heldOut=${r.heldOut}  split=${r.split}  sha=${r.gitSha}  cases=${r.cases} passed=${r.passedCases}  gatesPassed=${r.gatesPassed}  case rows=${r.caseResults.length}`,
    `\n    falseApprovalRate=${m('false_approval_rate')} recall=${m('exception_recall')} precision=${m('exception_precision')} minRecall=${m('min_recall_by_code')} field=${m('field_accuracy')}`,
  );
}
