import { z } from 'zod';
import { ExceptionCode } from './invoices';

/**
 * The eval metrics the scoreboard shows, in order. `gate` is the PRD Goals-table gate; a metric
 * with no gate only reports. The Python runner (`evals/src/evals/metrics.py`, `GATES`) enforces the
 * same bounds when it exits non-zero; the API recomputes `passed` from this table.
 */
export const EVAL_METRICS = [
  { name: 'false_approval_rate', label: 'False approval rate', gate: { op: '<=', bound: 0 } },
  { name: 'exception_recall', label: 'Exception recall', gate: { op: '>=', bound: 0.95 } },
  {
    name: 'min_recall_by_code',
    label: 'Lowest recall of any code',
    gate: { op: '>=', bound: 0.85 },
  },
  { name: 'exception_precision', label: 'Exception precision', gate: { op: '>=', bound: 0.85 } },
  { name: 'field_accuracy', label: 'Field accuracy', gate: { op: '>=', bound: 0.97 } },
  { name: 'grounded_rate', label: 'Grounded rate', gate: { op: '>=', bound: 1 } },
  { name: 'line_match_f1', label: 'Line-match F1', gate: { op: '>=', bound: 0.95 } },
  { name: 'route_accuracy', label: 'Route accuracy', gate: null },
] as const;

const Ratio = z.number().min(0).max(1).nullable();

const CaseOutcome = z.object({
  status: z.string().min(1).max(40),
  codes: z.array(z.string().min(1).max(40)).max(40),
});

/** Body of `POST /v1/eval-runs` (CI token), as `evals.runner.to_api_body` writes it. */
export const EvalRunInput = z.object({
  gitSha: z.string().min(1).max(64),
  split: z.enum(['dev', 'test']),
  promptVersion: z.string().max(80).nullable().optional(),
  /** Models the run used; left out, the API records the models configured for extraction and the agent. */
  models: z.array(z.string().max(80)).max(10).optional(),
  metrics: z.record(z.string(), Ratio),
  recallByCode: z.record(z.string(), z.number().min(0).max(1)),
  precisionByCode: z.record(z.string(), Ratio),
  cases: z
    .array(
      z.object({
        caseId: z.string().min(1).max(120),
        invoiceId: z.string().max(80).nullable().optional(),
        expected: CaseOutcome,
        actual: CaseOutcome.extend({
          /** Where a failed case went wrong (parse, extract, match, route, explain); tagging arrives in T-26. */
          failureStage: z.string().max(40).nullable().optional(),
        }),
        passed: z.boolean(),
      }),
    )
    .max(500),
});
export type EvalRunInput = z.infer<typeof EvalRunInput>;

export const EvalMetric = z.object({
  name: z.string(),
  label: z.string(),
  value: z.number().nullable(),
  gate: z.object({ op: z.enum(['<=', '>=']), bound: z.number() }).nullable(),
  /** Null when the metric has no gate, or no value was reported. */
  passed: z.boolean().nullable(),
});

export const EvalCaseResult = z.object({
  caseId: z.string(),
  invoiceId: z.string().nullable(),
  expected: z.object({ status: z.string(), codes: z.array(z.string()) }),
  actual: z.object({ status: z.string(), codes: z.array(z.string()) }),
  passed: z.boolean(),
  failureStage: z.string().nullable(),
});

/**
 * What a run is, so a page can say how far to trust it (decision 0049). `ci-pr` is a run CI posted for a
 * pull request: it is never a headline result and the public routes do not return it.
 */
export const EVAL_RUN_KINDS = [
  'dev-baseline',
  'held-out',
  'held-out-retired',
  'post-fix-rescore',
  'ci-pr',
] as const;
export const EvalRunKind = z.enum(EVAL_RUN_KINDS);
export type EvalRunKind = z.infer<typeof EvalRunKind>;

/** One row of `GET /v1/eval-runs`. */
export const EvalRunListItem = z.object({
  id: z.string(),
  gitSha: z.string(),
  split: z.enum(['dev', 'test']),
  promptVersion: z.string().nullable(),
  models: z.array(z.string()),
  createdAt: z.number().int(),
  gatesPassed: z.boolean(),
  cases: z.number().int(),
  passedCases: z.number().int(),
  kind: EvalRunKind,
  /** True only for a run on a split whose code was frozen before the split was read. */
  heldOut: z.boolean(),
  /** Short display text, for example "Held-out test split (T-26b)". */
  label: z.string(),
  /** One line on the result, for example the gate that failed. */
  note: z.string().nullable(),
});
export type EvalRunListItem = z.infer<typeof EvalRunListItem>;

/** `GET /v1/eval-runs/:id`. */
export const EvalRun = EvalRunListItem.extend({
  metrics: z.array(EvalMetric),
  byCode: z.array(
    z.object({
      code: ExceptionCode,
      recall: z.number().nullable(),
      precision: z.number().nullable(),
    }),
  ),
  caseResults: z.array(EvalCaseResult),
});
export type EvalRun = z.infer<typeof EvalRun>;

export const EvalRunsPage = z.object({ items: z.array(EvalRunListItem) });
export type EvalRunsPage = z.infer<typeof EvalRunsPage>;
export type EvalMetric = z.infer<typeof EvalMetric>;
