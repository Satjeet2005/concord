import {
  EVAL_METRICS,
  type EvalMetric,
  type EvalRun,
  EvalRunInput,
  type EvalRunKind,
  type EvalRunListItem,
  ExceptionCode,
  ModelsConfig,
} from '@concord/contracts';
import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import models from '../../config/models.default.json';
import { requireCiToken, type UserVars } from '../auth';
import { makeDb } from '../db/client';
import { detId } from '../db/ids';
import { evalCaseResults, evalRuns } from '../db/schema';
import { publicIpLimit } from '../limits';
import { problem } from '../problem';

const passes = (v: number | null, g: { op: '<=' | '>='; bound: number } | null): boolean | null =>
  v === null || g === null ? null : g.op === '<=' ? v <= g.bound : v >= g.bound;

/** The models the API is configured to use for extraction and the agent, when a run does not say. */
async function configuredModels(kv: KVNamespace): Promise<string[]> {
  const raw = await kv.get('config:models');
  const cfg = ModelsConfig.parse(raw ? JSON.parse(raw) : models);
  return [
    ...new Set([cfg.purposes.extract[0], cfg.purposes.agent[0]].filter((m): m is string => !!m)),
  ];
}

/** How a run is shown (decision 0049). Kept in the `metrics` JSON, which has no column to spare. */
export type RunMeta = { kind: EvalRunKind; heldOut: boolean; label: string; note: string | null };

export type Stored = {
  metrics: Record<string, number | null>;
  recallByCode: Record<string, number>;
  precisionByCode: Record<string, number | null>;
  meta?: RunMeta;
  /** Case counts for a run that has no per-case rows (a committed summary, not a runner report). */
  summary?: { cases: number; passedCases: number };
};

/** A run posted by CI carries no meta: it is a pull-request run, never a headline result. */
const metaOf = (r: typeof evalRuns.$inferSelect): RunMeta => {
  const stored = JSON.parse(r.metrics ?? '{}') as Partial<Stored>;
  return (
    stored.meta ?? {
      kind: 'ci-pr',
      heldOut: false,
      label: `CI run ${(r.gitSha ?? '').slice(0, 7)} (${r.split ?? 'dev'} split)`,
      note: null,
    }
  );
};

/** Headline results first: the held-out run, then what was learned after it, then the rest. */
const KIND_ORDER: EvalRunKind[] = [
  'held-out',
  'post-fix-rescore',
  'held-out-retired',
  'dev-baseline',
  'ci-pr',
];

const summaryOf = (r: typeof evalRuns.$inferSelect) =>
  (JSON.parse(r.metrics ?? '{}') as Partial<Stored>).summary;

const item = (
  r: typeof evalRuns.$inferSelect,
  rows: number,
  rowsPassed: number,
): EvalRunListItem => {
  const sum = summaryOf(r);
  const cases = rows > 0 || !sum ? rows : sum.cases;
  const passed = rows > 0 || !sum ? rowsPassed : sum.passedCases;
  return itemOf(r, cases, passed);
};

const itemOf = (
  r: typeof evalRuns.$inferSelect,
  cases: number,
  passed: number,
): EvalRunListItem => ({
  ...metaOf(r),
  id: r.id,
  gitSha: r.gitSha ?? '',
  split: (r.split ?? 'dev') as 'dev' | 'test',
  promptVersion: r.promptVersion,
  models: JSON.parse(r.models ?? '[]') as string[],
  createdAt: r.createdAt ?? 0,
  gatesPassed: r.gatesPassed === 1,
  cases,
  passedCases: passed,
});

export const evalRunRoutes = new Hono<UserVars>()
  .post('/', requireCiToken, async (c) => {
    const parsed = EvalRunInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return problem(c, 400, 'VALIDATION_FAILED', 'The eval report is not in the expected shape.');
    }
    const b = parsed.data;
    if (new Set(b.cases.map((x) => x.caseId)).size !== b.cases.length) {
      return problem(c, 400, 'VALIDATION_FAILED', 'A caseId appears twice.');
    }
    const db = makeDb(c.env.DB);
    const id = await detId('ev', crypto.randomUUID());
    // A run passes its gates only when every gated metric was reported and passed.
    const gatesPassed = EVAL_METRICS.filter((m) => m.gate).every(
      (m) => passes(b.metrics[m.name] ?? null, m.gate) === true,
    );
    const stored: Stored = {
      metrics: b.metrics,
      recallByCode: b.recallByCode,
      precisionByCode: b.precisionByCode,
    };
    await db.insert(evalRuns).values({
      id,
      gitSha: b.gitSha,
      split: b.split,
      promptVersion: b.promptVersion ?? null,
      models: JSON.stringify(b.models ?? (await configuredModels(c.env.CONFIG))),
      metrics: JSON.stringify(stored),
      gatesPassed: gatesPassed ? 1 : 0,
      createdAt: Date.now(),
    });
    for (let i = 0; i < b.cases.length; i += 10) {
      await db.insert(evalCaseResults).values(
        b.cases.slice(i, i + 10).map((x) => ({
          runId: id,
          caseId: x.caseId,
          invoiceId: x.invoiceId ?? null,
          expected: JSON.stringify(x.expected),
          // The failure stage rides in `actual` (the table has no column for it, and a column is an ALTER).
          actual: JSON.stringify({ ...x.actual, failureStage: x.actual.failureStage ?? null }),
          passed: x.passed ? 1 : 0,
        })),
      );
    }
    return c.json({ id, gatesPassed }, 201);
  })

  // The two reads below are public: no token, read-only, a per-IP limit. The list leaves out CI pull-request runs.
  .get('/', publicIpLimit, async (c) => {
    const db = makeDb(c.env.DB);
    const split = c.req.query('split');
    if (split !== undefined && split !== 'dev' && split !== 'test') {
      return problem(c, 400, 'VALIDATION_FAILED', 'split is dev or test.');
    }
    const runs = (await db.select().from(evalRuns).orderBy(desc(evalRuns.createdAt)).limit(100))
      .filter((r) => (!split || r.split === split) && metaOf(r).kind !== 'ci-pr')
      .sort((a, b) => KIND_ORDER.indexOf(metaOf(a).kind) - KIND_ORDER.indexOf(metaOf(b).kind));
    const cases = await db.select().from(evalCaseResults);
    return c.json({
      items: runs.map((r) => {
        const mine = cases.filter((x) => x.runId === r.id);
        return item(r, mine.length, mine.filter((x) => x.passed === 1).length);
      }),
    });
  })

  .get('/:id', publicIpLimit, async (c) => {
    const db = makeDb(c.env.DB);
    const [r] = await db
      .select()
      .from(evalRuns)
      .where(eq(evalRuns.id, c.req.param('id')));
    if (!r) return problem(c, 404, 'NOT_FOUND', 'No such eval run.');
    const rows = await db.select().from(evalCaseResults).where(eq(evalCaseResults.runId, r.id));
    const s = JSON.parse(r.metrics ?? '{}') as Stored;
    const metrics: EvalMetric[] = EVAL_METRICS.map((m) => {
      const value = s.metrics[m.name] ?? null;
      return { name: m.name, label: m.label, value, gate: m.gate, passed: passes(value, m.gate) };
    });
    const codes = [...new Set([...Object.keys(s.recallByCode), ...Object.keys(s.precisionByCode)])]
      .filter((k) => ExceptionCode.safeParse(k).success)
      .sort();
    const caseResults = rows
      .map((x) => {
        const actual = JSON.parse(x.actual ?? '{}') as {
          status: string;
          codes: string[];
          failureStage?: string | null;
        };
        return {
          caseId: x.caseId ?? '',
          invoiceId: x.invoiceId,
          expected: JSON.parse(x.expected ?? '{}') as { status: string; codes: string[] },
          actual: { status: actual.status, codes: actual.codes },
          passed: x.passed === 1,
          failureStage: actual.failureStage ?? null,
        };
      })
      .sort((a, b) => a.caseId.localeCompare(b.caseId));
    const body: EvalRun = {
      ...item(r, rows.length, rows.filter((x) => x.passed === 1).length),
      metrics,
      byCode: codes.map((code) => ({
        code: code as EvalRun['byCode'][number]['code'],
        recall: s.recallByCode[code] ?? null,
        precision: s.precisionByCode[code] ?? null,
      })),
      caseResults,
    };
    return c.json(body);
  });
