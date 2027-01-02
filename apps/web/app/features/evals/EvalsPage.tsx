import type { EvalRun, EvalRunKind, EvalRunListItem } from '@concord/contracts';
import { ShieldCheck } from 'lucide-react';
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
const NOT_RECORDED = 'not recorded for this run';

/** What each kind of run is, in a word, so nobody reads a tuning-set number as a held-out one. */
const KIND_TAG: Record<EvalRunKind, string> = {
  'held-out': 'Held-out',
  'held-out-retired': 'Retired',
  'post-fix-rescore': 'NOT held-out',
  'dev-baseline': 'Tuning set',
  'ci-pr': 'CI pull request',
};

/** The context rows under the headline, in the order a reader should trust them. */
const CONTEXT_ORDER: EvalRunKind[] = ['held-out-retired', 'post-fix-rescore', 'dev-baseline'];

/**
 * `GET /v1/eval-runs` (public): the held-out run is the headline, picked by its `kind`, never by list
 * position. The retired run, the post-fix re-score and the dev baseline follow as labelled rows, with
 * the API's own `label` and `note`. Failed gates are shown as failed.
 */
export function EvalsPage() {
  const { endpoints } = useSession();
  const runs = useRemote(() => endpoints.evalRuns(), [endpoints]);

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
  const items = runs.data.items.filter((r) => r.kind !== 'ci-pr');
  if (items.length === 0)
    return (
      <Card>
        <EmptyState icon={ShieldCheck} title="No eval runs yet">
          CI posts a run after each eval.
        </EmptyState>
      </Card>
    );

  const headline = items.find((r) => r.kind === 'held-out');
  const context = CONTEXT_ORDER.flatMap((k) => items.filter((r) => r.kind === k));

  return (
    <div className="space-y-4">
      {headline ? (
        <RunCard item={headline} headline />
      ) : (
        <Card>
          <EmptyState icon={ShieldCheck} title="No held-out run is recorded">
            The runs below were not scored on a split the code had never seen.
          </EmptyState>
        </Card>
      )}
      {context.length > 0 && <Eyebrow>Other runs, for context</Eyebrow>}
      {context.map((r) => (
        <RunCard key={r.id} item={r} />
      ))}
    </div>
  );
}

function RunCard({ item, headline = false }: { item: EvalRunListItem; headline?: boolean }) {
  const { endpoints } = useSession();
  const run = useRemote(() => endpoints.evalRun(item.id), [endpoints, item.id]);
  if (run.status === 'loading') return <Skeleton className="h-64 w-full" />;
  if (run.status === 'error')
    return (
      <Card>
        <EmptyState
          icon={ShieldCheck}
          title={`${item.label} could not be loaded`}
          action={<Button onClick={run.reload}>Try again</Button>}
        >
          {run.error.message}
        </EmptyState>
      </Card>
    );
  return <RunView run={run.data} headline={headline} />;
}

function RunView({ run, headline }: { run: EvalRun; headline: boolean }) {
  const Title = headline ? 'h2' : 'h3';
  const Sub = headline ? 'h3' : 'h4';
  const failed = run.caseResults.filter((c) => !c.passed);
  return (
    <Card className="space-y-5 p-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <Title
            className={
              headline
                ? 'text-[28px] font-medium tracking-[-0.025em] text-ink'
                : 'text-[20px] font-medium tracking-[-0.02em] text-ink'
            }
          >
            {run.label}
          </Title>
          <StatusPill tone={run.heldOut ? 'proven' : 'neutral'}>{KIND_TAG[run.kind]}</StatusPill>
          <StatusPill tone={run.gatesPassed ? 'proven' : 'blocked'}>
            {run.gatesPassed ? 'All gates pass' : 'A gate failed'}
          </StatusPill>
        </div>
        {run.note && <p className="text-[13.5px] text-ink-body">{run.note}</p>}
        <p className="text-[13.5px] text-ink">
          {run.passedCases} of {run.cases} cases pass
        </p>
        <p className="text-[12.5px] text-ink-muted">
          {run.split} split · prompt {run.promptVersion ?? 'not recorded'} ·{' '}
          {run.models.join(', ') || 'not recorded'}
        </p>
      </div>

      <table className="w-full text-left text-[13px]">
        <caption className="sr-only">Gates for {run.label}</caption>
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
              <td className="tabular-nums">
                {m.value === null ? (
                  <span className="text-ink-muted">{NOT_RECORDED}</span>
                ) : (
                  fmt(m.value)
                )}
              </td>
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

      <section aria-label={`By exception code, ${run.label}`}>
        <Sub className="mb-2 text-[15px] font-medium text-ink">By exception code</Sub>
        {run.byCode.length === 0 ? (
          <p className="text-[13.5px] text-ink-secondary">
            Per-code recall and precision are {NOT_RECORDED}.
          </p>
        ) : (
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
        )}
      </section>

      <section aria-label={`Failed cases, ${run.label}`}>
        <Eyebrow>Failed cases</Eyebrow>
        {run.caseResults.length === 0 ? (
          <p className="mt-2 text-[13.5px] text-ink-secondary">
            Case-by-case results are {NOT_RECORDED}.
          </p>
        ) : failed.length === 0 ? (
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
      </section>
    </Card>
  );
}
