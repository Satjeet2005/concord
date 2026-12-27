import type { EvalRun } from '@concord/contracts';
import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { Skeleton } from '../../components/ui/Skeleton';
import { StatusPill } from '../../components/ui/StatusPill';
import { useRemote } from '../../data/remote';
import { codeLabel } from '../../lib/codes';
import { useSession } from '../../lib/session';

const fmt = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

/** `GET /v1/eval-runs`: the newest run's gates, per-code recall and precision, and the failed cases. */
export function EvalsPage() {
  const { endpoints } = useSession();
  const [picked, setPicked] = useState<string | null>(null);
  const runs = useRemote(() => endpoints.evalRuns(), [endpoints]);
  const id = picked ?? runs.data?.items[0]?.id ?? null;
  const run = useRemote(
    () => (id ? endpoints.evalRun(id) : Promise.resolve(null)),
    [endpoints, id],
  );

  if (runs.status === 'loading')
    return (
      <Card className="space-y-4 p-6" aria-busy="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </Card>
    );
  if (runs.status === 'error')
    return (
      <Card>
        <EmptyState
          icon={ShieldCheck}
          title="Eval runs are not available"
          action={<Button onClick={runs.reload}>Try again</Button>}
        >
          {runs.error.message}
        </EmptyState>
      </Card>
    );
  if (runs.data.items.length === 0)
    return (
      <Card>
        <EmptyState icon={ShieldCheck} title="No eval runs yet">
          CI posts a run after each eval.
        </EmptyState>
      </Card>
    );

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <label htmlFor="eval-run" className="text-[13px] text-ink-secondary">
          Run
        </label>
        <select
          id="eval-run"
          value={id ?? ''}
          onChange={(e) => setPicked(e.target.value)}
          className="h-9 rounded-full border border-card-border bg-surface px-3 text-[13px] text-ink"
        >
          {runs.data.items.map((r) => (
            <option key={r.id} value={r.id}>
              {r.gitSha.slice(0, 7)} · {r.split} · {new Date(r.createdAt).toLocaleString('en-IN')}
            </option>
          ))}
        </select>
      </Card>
      {run.status === 'loading' && <Skeleton className="h-64 w-full" />}
      {run.status === 'error' && (
        <Card>
          <EmptyState icon={ShieldCheck} title="This run could not be loaded">
            {run.error.message}
          </EmptyState>
        </Card>
      )}
      {run.status === 'ready' && run.data && <RunView run={run.data} />}
    </div>
  );
}

function RunView({ run }: { run: EvalRun }) {
  const failed = run.caseResults.filter((c) => !c.passed);
  return (
    <>
      <Card className="space-y-4 p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[28px] font-medium tracking-[-0.025em] text-ink">
            {run.passedCases} of {run.cases} cases pass
          </h2>
          <StatusPill tone={run.gatesPassed ? 'proven' : 'blocked'}>
            {run.gatesPassed ? 'All gates pass' : 'A gate failed'}
          </StatusPill>
        </div>
        <p className="text-[12.5px] text-ink-muted">
          {run.split} split · prompt {run.promptVersion ?? 'n/a'} ·{' '}
          {run.models.join(', ') || 'no models'}
        </p>
        <table className="w-full text-left text-[13px]">
          <caption className="sr-only">Gates</caption>
          <thead>
            <tr className="text-ink-muted">
              <th scope="col" className="py-1 font-normal">
                Metric
              </th>
              <th scope="col" className="py-1 font-normal">
                Value
              </th>
              <th scope="col" className="py-1 font-normal">
                Gate
              </th>
              <th scope="col" className="py-1 font-normal">
                Result
              </th>
            </tr>
          </thead>
          <tbody>
            {run.metrics.map((m) => (
              <tr key={m.name} className="border-t border-row-border">
                <th scope="row" className="py-2 font-normal text-ink">
                  {m.label}
                </th>
                <td className="tabular-nums">{fmt(m.value)}</td>
                <td className="tabular-nums text-ink-secondary">
                  {m.gate ? `${m.gate.op} ${fmt(m.gate.bound)}` : 'reports only'}
                </td>
                <td>
                  {m.passed === null ? (
                    <span className="text-ink-muted">n/a</span>
                  ) : (
                    <StatusPill tone={m.passed ? 'proven' : 'blocked'}>
                      {m.passed ? 'Pass' : 'Fail'}
                    </StatusPill>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="p-6">
        <h3 className="mb-3 text-[15px] font-medium text-ink">By exception code</h3>
        <table className="w-full text-left text-[13px]">
          <caption className="sr-only">Recall and precision by exception code</caption>
          <thead>
            <tr className="text-ink-muted">
              <th scope="col" className="py-1 font-normal">
                Code
              </th>
              <th scope="col" className="py-1 font-normal">
                Recall
              </th>
              <th scope="col" className="py-1 font-normal">
                Precision
              </th>
            </tr>
          </thead>
          <tbody>
            {run.byCode.map((c) => (
              <tr key={c.code} className="border-t border-row-border">
                <th scope="row" className="py-2 font-normal text-ink">
                  {codeLabel(c.code)}
                </th>
                <td className="tabular-nums">{fmt(c.recall)}</td>
                <td className="tabular-nums">{fmt(c.precision)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="p-6">
        <Eyebrow>Failed cases</Eyebrow>
        {failed.length === 0 ? (
          <p className="mt-2 text-[13.5px] text-ink-secondary">Every case passed.</p>
        ) : (
          <ul className="mt-2 list-none space-y-2 p-0">
            {failed.map((c) => (
              <li key={c.caseId} className="text-[13px] text-ink">
                <span className="font-mono">{c.caseId}</span>
                <span className="text-ink-secondary">
                  {' '}
                  expected {c.expected.status} [{c.expected.codes.join(', ') || 'none'}], got{' '}
                  {c.actual.status} [{c.actual.codes.join(', ') || 'none'}]
                  {c.failureStage ? ` · failed at ${c.failureStage}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
