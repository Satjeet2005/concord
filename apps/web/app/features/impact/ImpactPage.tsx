import { TrendingUp } from 'lucide-react';
import { KpiStrip } from '../../components/data/Metric';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { Skeleton } from '../../components/ui/Skeleton';
import { useCurrentBatchId } from '../../data/hooks';
import { useRemote } from '../../data/remote';
import { codeLabel } from '../../lib/codes';
import { formatInr } from '../../lib/money';
import { useSession } from '../../lib/session';
import { NoBatch } from '../batch/ForeignBatch';

const pct = (r: number | null) => (r === null ? 'n/a' : `${(r * 100).toFixed(1)}%`);
const secs = (ms: number | null) => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(1)} s`);
const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(4)}`;
const usdPer = (v: number | null) => (v === null ? 'n/a' : `$${v.toFixed(4)}`);

/** `GET /v1/metrics/summary`, shown as the PRD's impact table. Nothing here is computed in the browser. */
export function ImpactPage() {
  const { endpoints, admin } = useSession();
  const current = useCurrentBatchId();
  // The fixture batch id means nothing to the API.
  const batchId = current.isFixture ? null : current.batchId;
  // A visitor sees the figures of their own sample batch and nothing wider: with no batch there is
  // nothing to show, so no request goes out and the global numbers are never reached.
  const needsBatch = !admin && !current.isFixture && batchId === null;
  const m = useRemote(
    () => (needsBatch ? Promise.resolve(null) : endpoints.metrics(batchId ? { batchId } : {})),
    [endpoints, batchId, needsBatch],
  );

  if (needsBatch)
    return (
      <Card>
        <NoBatch title="No batch yet">Run the sample batch to see its impact figures.</NoBatch>
      </Card>
    );

  if (m.status === 'loading')
    return (
      <Card className="space-y-4 p-6" aria-busy="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-20 w-full" />
      </Card>
    );
  if (m.status === 'error')
    return (
      <Card>
        <EmptyState
          icon={TrendingUp}
          title="Metrics are not available"
          action={<Button onClick={m.reload}>Try again</Button>}
        >
          {m.error.message}
        </EmptyState>
      </Card>
    );

  const d = m.data;
  if (d === null) return null;
  if (d.window.invoices === 0)
    return (
      <Card>
        <EmptyState icon={TrendingUp} title="No invoices in this window">
          Run a batch to see the impact numbers.
        </EmptyState>
      </Card>
    );
  const max = Math.max(1, ...d.exceptionsByCode.map((e) => e.count));

  return (
    <div className="space-y-4">
      <Card className="space-y-5 p-6">
        <div>
          <Eyebrow>
            {d.window.batchId ? `Batch · ${d.window.batchId.slice(-8)}` : 'All batches'}
          </Eyebrow>
          <h2 className="mt-1 text-[28px] font-medium tracking-[-0.025em] text-ink">
            {pct(d.touchless.rate)} touchless
          </h2>
          <p className="text-[13.5px] text-ink-secondary">
            {d.touchless.count} of {d.window.invoices} invoices needed no person.
          </p>
        </div>
        <KpiStrip
          items={[
            { label: 'Invoices', value: d.window.invoices },
            { label: 'Amount at risk caught', value: formatInr(d.amountAtRiskCaughtPaise) },
            {
              label: 'Time to status',
              value: secs(d.latencyMs.p50),
              hint: `p95 ${secs(d.latencyMs.p95)} · ${d.latencyMs.samples} untouched`,
            },
            {
              label: 'Cost per invoice',
              value: usdPer(d.cost.billedPerInvoiceUsd),
              hint: `${usdPer(d.cost.paidEquivPerInvoiceUsd)} at paid prices`,
            },
          ]}
        />
      </Card>

      <Card className="p-6">
        <h3 className="mb-3 text-[15px] font-medium text-ink">Exceptions by code</h3>
        {d.exceptionsByCode.length === 0 ? (
          <p className="text-[13.5px] text-ink-secondary">No exceptions in this window.</p>
        ) : (
          <ul className="list-none space-y-2 p-0">
            {d.exceptionsByCode.map((e) => (
              <li key={e.code} className="flex items-center gap-3 text-[13px]">
                <span className="w-56 shrink-0 text-ink">{codeLabel(e.code)}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 rounded-full bg-variance"
                  style={{ width: `${(e.count / max) * 50}%` }}
                />
                <span className="tabular-nums text-ink-secondary">{e.count}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-6">
        <h3 className="mb-3 text-[15px] font-medium text-ink">Model use</h3>
        <KpiStrip
          items={[
            { label: 'Model calls', value: d.cost.llmCalls },
            {
              label: 'Tokens',
              value: (d.cost.inputTokens + d.cost.outputTokens).toLocaleString('en-IN'),
              hint: `${d.cost.inputTokens.toLocaleString('en-IN')} in · ${d.cost.outputTokens.toLocaleString('en-IN')} out`,
            },
            { label: 'Billed', value: usd(d.cost.billedMicroUsd) },
            { label: 'At paid prices', value: usd(d.cost.paidEquivMicroUsd) },
          ]}
        />
      </Card>
    </div>
  );
}
