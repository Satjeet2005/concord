import { EVAL_METRICS, type EvalMetric, type EvalRun, ExceptionCode } from '@concord/contracts';
import type { RunMeta, Stored } from '../routes/eval-runs';

/**
 * The four headline eval runs, built from the reports committed to the repo (decision 0049), and the SQL
 * that puts them in `eval_runs`. Pure: `read` returns a file's text. Nothing is computed beyond what a
 * committed file states, and a value a file does not state is null.
 */
export const PUBLIC_EVAL_SOURCES = {
  dev: 'evals/baseline/dev.json',
  t26: 'evals/baseline/test.json',
  t26b: 'docs/evals/t26b/20261229T083549Z_7c5eb43.json',
  postfix: 'docs/evals/t26b/postfix-rescore_20261229T103658Z_9337b9e.json',
} as const;

/** The reports do not record the model, so none is claimed. */
const MODELS = ['not recorded'];

type Num = number | null;
const passes = (v: Num, g: { op: '<=' | '>='; bound: number } | null): boolean | null =>
  v === null || g === null ? null : g.op === '<=' ? v <= g.bound : v >= g.bound;

const metricList = (values: Record<string, Num>): EvalMetric[] =>
  EVAL_METRICS.map((m) => {
    const value = values[m.name] ?? null;
    return { name: m.name, label: m.label, value, gate: m.gate, passed: passes(value, m.gate) };
  });

const byCode = (recall: Record<string, number>, precision: Record<string, number | null>) =>
  [...new Set([...Object.keys(recall), ...Object.keys(precision)])]
    .filter((k) => ExceptionCode.safeParse(k).success)
    .sort()
    .map((code) => ({
      code: code as EvalRun['byCode'][number]['code'],
      recall: recall[code] ?? null,
      precision: precision[code] ?? null,
    }));

const stamp = (at: string): number =>
  Date.parse(
    `${at.slice(0, 4)}-${at.slice(4, 6)}-${at.slice(6, 8)}T${at.slice(9, 11)}:${at.slice(11, 13)}:${at.slice(13, 15)}Z`,
  );

type Baseline = {
  invoices: number;
  metrics: Record<string, Num>;
  counts: { false_approvals: number };
  gates: Record<string, boolean>;
};

/** `evals/baseline/{dev,test}.json`: summary only, no per-case rows and no per-code table. */
function fromBaseline(
  b: Baseline,
  head: Pick<
    EvalRun,
    'id' | 'gitSha' | 'split' | 'promptVersion' | 'models' | 'createdAt' | keyof RunMeta
  >,
  problemInvoices: number,
  groundedNotGated = false,
): EvalRun {
  const m = metricList({
    ...b.metrics,
    // The rate is the count over the invoices that had a problem planted.
    false_approval_rate: b.counts.false_approvals / problemInvoices,
  });
  const passedCases = Math.round((b.metrics.route_accuracy ?? 0) * b.invoices);
  return {
    ...head,
    gatesPassed: Object.values(b.gates).every(Boolean),
    cases: b.invoices,
    passedCases,
    metrics: groundedNotGated
      ? m.map((x) => (x.name === 'grounded_rate' ? { ...x, gate: null, passed: null } : x))
      : m,
    byCode: [],
    caseResults: [],
  };
}

type Report = {
  at: string;
  sha: string;
  prompt_version?: string;
  cases: number;
  gates_passed: boolean;
  metrics: Record<string, unknown> & {
    recall_by_code: Record<string, number>;
    precision_by_code: Record<string, number | null>;
  };
  case_results: {
    caseId: string;
    invoiceId?: string | null;
    expected: { status: string; codes: string[] };
    actual: { status: string; codes: string[] };
    passed: boolean;
  }[];
};

/** `docs/evals/t26b/*.json`: the runner's own report, with every case. */
function fromReport(r: Report, id: string, meta: RunMeta): EvalRun {
  const values: Record<string, Num> = {};
  for (const m of EVAL_METRICS) {
    const v = r.metrics[m.name];
    values[m.name] = typeof v === 'number' ? v : null;
  }
  const caseResults = r.case_results
    .map((x) => ({
      caseId: x.caseId,
      invoiceId: x.invoiceId ?? null,
      expected: x.expected,
      actual: { status: x.actual.status, codes: x.actual.codes },
      passed: x.passed,
      failureStage: null,
    }))
    .sort((a, b) => a.caseId.localeCompare(b.caseId));
  return {
    ...meta,
    id,
    gitSha: r.sha,
    split: 'test',
    promptVersion: r.prompt_version ?? 'extract.invoice@v4',
    models: MODELS,
    createdAt: stamp(r.at),
    gatesPassed: r.gates_passed,
    cases: r.cases,
    passedCases: caseResults.filter((c) => c.passed).length,
    metrics: metricList(values),
    byCode: byCode(r.metrics.recall_by_code, r.metrics.precision_by_code),
    caseResults,
  };
}

export function buildHeadlineRuns(read: (path: string) => string): EvalRun[] {
  const json = <T>(p: string) => JSON.parse(read(p)) as T;
  const dev = json<Baseline>(PUBLIC_EVAL_SOURCES.dev);
  const t26 = json<Baseline>(PUBLIC_EVAL_SOURCES.t26);
  const t26b = json<Report>(PUBLIC_EVAL_SOURCES.t26b);
  const postfix = json<Report>(PUBLIC_EVAL_SOURCES.postfix);

  return [
    fromBaseline(
      dev,
      {
        id: 'ev_dev_baseline',
        gitSha: '8723a79',
        split: 'dev',
        promptVersion: null,
        models: MODELS,
        createdAt: 1798436603000,
        kind: 'dev-baseline',
        heldOut: false,
        label: 'Dev split (tuning set)',
        note: 'The offline path on the 160 dev invoices, the split the rules were built on. Passed count derived (route accuracy x invoices). Line-match F1 is not recorded.',
      },
      // No false approvals were counted on dev, so the rate is 0 whatever the denominator.
      dev.invoices,
      // dev.json scores grounding over every field; the gate is over the fields of ready invoices, which it counts apart.
      true,
    ),
    fromBaseline(
      t26,
      {
        id: 'ev_t26_test',
        gitSha: '95480a3',
        split: 'test',
        promptVersion: 'extract.invoice@v4',
        models: MODELS,
        createdAt: 1798459339000,
        kind: 'held-out-retired',
        heldOut: true,
        label: 'First held-out run (T-26), failed; split retired',
        note: '4 gates failed: 1 false approval, recall 0.940, lowest per-code recall 0.750, field accuracy 0.931. 8 invoices hit a provider 429. Passed count derived (route accuracy x invoices). Per-case rows and line-match F1 are not committed.',
      },
      // 49 of the 107 invoices carried a planted problem (docs/evals/t26-test-split.md).
      49,
    ),
    fromReport(t26b, 'ev_t26b_heldout', {
      kind: 'held-out',
      heldOut: true,
      label: 'Held-out test split (T-26b)',
      note: 'One gate failed: lowest per-code recall 0.833 (GST_RATE_INVALID, 5 of 6). 0 false approvals.',
    }),
    fromReport(postfix, 'ev_t26b_postfix', {
      kind: 'post-fix-rescore',
      heldOut: false,
      label: 'Post-fix re-score: not held-out',
      note: 'The stored T-26b output scored again after the T-35 rule fix, with no new request. The rule changed after the split was read, so this is not a held-out result.',
    }),
  ];
}

/** What `eval_runs.metrics` holds for a run (the shape `GET /v1/eval-runs/:id` reads back). */
export function storedOf(run: EvalRun): Stored {
  const recallByCode: Record<string, number> = {};
  const precisionByCode: Record<string, number | null> = {};
  for (const c of run.byCode) {
    if (c.recall !== null) recallByCode[c.code] = c.recall;
    precisionByCode[c.code] = c.precision;
  }
  return {
    metrics: Object.fromEntries(run.metrics.map((m) => [m.name, m.value])),
    recallByCode,
    precisionByCode,
    meta: { kind: run.kind, heldOut: run.heldOut, label: run.label, note: run.note },
    ...(run.caseResults.length === 0
      ? { summary: { cases: run.cases, passedCases: run.passedCases } }
      : {}),
  };
}

const q = (v: string | number | null): string =>
  v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replaceAll("'", "''")}'`;

/** Additive inserts only. `OR IGNORE` on the primary key, so a second run changes nothing. */
export function backfillSql(runs: EvalRun[]): string[] {
  const out: string[] = [];
  for (const r of runs) {
    out.push(
      `INSERT OR IGNORE INTO eval_runs (id, git_sha, split, prompt_version, models, metrics, gates_passed, created_at) VALUES (${[
        q(r.id),
        q(r.gitSha),
        q(r.split),
        q(r.promptVersion),
        q(JSON.stringify(r.models)),
        q(JSON.stringify(storedOf(r))),
        r.gatesPassed ? 1 : 0,
        r.createdAt,
      ].join(', ')});`,
    );
    for (const c of r.caseResults) {
      out.push(
        `INSERT OR IGNORE INTO eval_case_results (run_id, case_id, invoice_id, expected, actual, passed) VALUES (${[
          q(r.id),
          q(c.caseId),
          q(c.invoiceId),
          q(JSON.stringify(c.expected)),
          q(JSON.stringify({ ...c.actual, failureStage: c.failureStage })),
          c.passed ? 1 : 0,
        ].join(', ')});`,
      );
    }
  }
  return out;
}
