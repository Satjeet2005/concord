import { Activity, ArrowRight, ArrowUpRight } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { GanttHeader, GanttRow } from '../../components/data/GanttRow';
import { KpiStrip } from '../../components/data/Metric';
import { SegmentedProgress } from '../../components/data/SegmentedProgress';
import { WaffleBar, WaffleLegend, waffleKindOf } from '../../components/data/WaffleBar';
import { ConnectionBanner, QuotaBanner } from '../../components/shell/Banners';
import { Card } from '../../components/ui/Card';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { Skeleton } from '../../components/ui/Skeleton';
import { StatusPill } from '../../components/ui/StatusPill';
import { useBatchMeta, useCurrentBatchId, useInvoiceList } from '../../data/hooks';
import { useVisitorToken } from '../../lib/batch';
import { STATUS_LABEL } from '../../lib/codes';
import { formatInr } from '../../lib/money';
import { useSession } from '../../lib/session';
import { STAGE_LABEL, STAGES } from '../../lib/steps';
import { useBatch } from '../../lib/useBatch';
import { NoBatch } from '../batch/ForeignBatch';
import { feedFrom, latestStatus, stagesFor } from './model';
import { SourceLabel } from './SourceLabel';

const KIND: Record<string, string> = {
  po: 'Purchase order',
  grn: 'Goods receipt',
  invoice: 'Invoice',
  unknown: 'Unknown',
};

export function LivePage({ WebSocketImpl }: { WebSocketImpl?: typeof WebSocket } = {}) {
  const { wsBaseUrl, authToken } = useSession();
  const { batchId, isFixture } = useCurrentBatchId();
  const list = useInvoiceList(batchId);
  const meta = useBatchMeta(batchId);
  const source = meta?.source ?? null;
  // A sample batch this session just started: its visitor token is stored before Live opens.
  const visitorToken = useVisitorToken(batchId);
  const reload = useRef(list.reload);
  reload.current = list.reload;
  const live = useBatch({
    batchId,
    wsBaseUrl,
    getToken: authToken,
    onResync: () => reload.current(),
    ...(WebSocketImpl ? { WebSocketImpl } : {}),
  });

  // Any invoice.status event (the pipeline, or another reviewer's decision over REST) refreshes the list.
  const statusEvents = live.events.filter((e) => e.type === 'invoice.status').length;
  useEffect(() => {
    if (statusEvents === 0) return;
    const t = setTimeout(() => reload.current(), 400);
    return () => clearTimeout(t);
  }, [statusEvents]);

  const items = list.data?.items ?? [];
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const byDoc = useMemo(() => new Map(items.map((i) => [i.docId, i])), [items]);
  const newest = useMemo(() => latestStatus(live.events), [live.events]);
  const feed = useMemo(() => feedFrom(live.events), [live.events]);

  if (!batchId) {
    return (
      <Card>
        <NoBatch title="No batch is running">Run the sample batch to watch it reconcile.</NoBatch>
      </Card>
    );
  }

  const st = live.state;
  const docs = st ? Object.entries(st.docs) : [];
  const doneDocs = docs.filter(([, d]) => d.status === 'done' || d.status === 'failed').length;
  const c = st?.counts;
  const quota = docs.some(([, d]) => d.error?.includes('QUOTA'));
  const state = st?.status ?? 'idle';
  const isSample = source === 'sample' || visitorToken !== null;
  // The Agent starts about a second after the 202, so a socket opened at once can sync "idle, no
  // documents" while REST already says processing. Until the first document is in, that is
  // "preparing": never an empty batch, a finished one, or no batch. Only a word from the Agent
  // (done or failed) or from REST (done or failed) ends the wait without a document.
  const finished =
    st?.status === 'done' ||
    st?.status === 'failed' ||
    meta?.status === 'done' ||
    meta?.status === 'failed';
  const awaitingFirstDoc = st !== null && docs.length === 0 && !finished;
  const waiting = st === null || awaitingFirstDoc;
  const preparing = awaitingFirstDoc || (st === null && isSample);
  const preparingText = isSample ? 'Preparing your sample batch…' : 'Preparing your batch…';
  const stateLabel = {
    idle: 'Waiting',
    processing: 'Processing',
    done: 'Batch complete',
    failed: 'Batch failed',
  }[state];

  return (
    <div className="space-y-4">
      {/* Fixtures open no socket, so there is nothing to reconnect to. */}
      {!(isFixture && !WebSocketImpl) && <ConnectionBanner status={live.status} />}
      {quota && <QuotaBanner />}
      <Card className="space-y-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Eyebrow>Batch · {batchId.slice(-8)}</Eyebrow>
              <SourceLabel source={source} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h2 className="text-hero font-medium tracking-[-0.025em] text-ink">
                {!waiting
                  ? `${doneDocs} of ${docs.length} documents read`
                  : preparing
                    ? preparingText
                    : 'Connecting…'}
              </h2>
              <StatusPill
                tone={state === 'done' ? 'proven' : state === 'failed' ? 'blocked' : 'action'}
                {...(state === 'processing' ? { icon: Activity } : {})}
              >
                {stateLabel}
              </StatusPill>
            </div>
          </div>
          <Link
            to="/queue"
            className="inline-flex h-[46px] items-center gap-2 rounded-full bg-action-cta px-6 text-[14px] font-medium text-ink-inverse shadow-cta"
          >
            Open invoice queue <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
        {items.length > 0 && (
          <div className="space-y-3">
            <WaffleBar blocks={items.map((i) => waffleKindOf(i.status))} label="Invoices" />
            <WaffleLegend
              items={(['approved', 'held', 'issue', 'pending'] as const).map((k) => ({
                kind: k,
                label: {
                  approved: 'Approved',
                  held: 'Ready',
                  issue: 'Issues',
                  pending: 'In progress',
                }[k],
                count: items.filter((i) => waffleKindOf(i.status) === k).length,
              }))}
            />
          </div>
        )}
        {!waiting && items.length === 0 && (
          <SegmentedProgress
            label="Documents"
            segments={[
              { key: 'done', value: doneDocs, tone: 'proven', name: 'read' },
              {
                key: 'left',
                value: Math.max(0, docs.length - doneDocs),
                tone: 'pending',
                name: 'waiting',
              },
            ]}
          />
        )}
        {c && !awaitingFirstDoc && (
          <KpiStrip
            items={[
              { label: 'Documents', value: c.docs },
              { label: 'Invoices', value: c.invoices },
              { label: 'Ready', value: c.ready },
              { label: 'Exceptions', value: c.exception, tone: 'variance' },
              { label: 'On hold', value: c.on_hold },
              { label: 'Approved', value: c.approved, tone: 'proven' },
            ]}
          />
        )}
      </Card>

      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-row-border px-6 py-4">
          <h3 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted">
            Pipeline trace · parse, extract, ground, validate, match, explain
          </h3>
          {!waiting && <span className="text-[12px] text-ink-muted">{docs.length} documents</span>}
        </div>
        {docs.length > 0 && (
          <GanttHeader stages={STAGES.map((s) => STAGE_LABEL[s])} last="Evidence" />
        )}
        {docs.length === 0 ? (
          <div aria-busy={waiting} className="space-y-3 px-6 py-8">
            {waiting && (
              <>
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </>
            )}
            <p className="text-center text-[13.5px] text-ink-secondary">
              {!waiting
                ? 'No documents in this batch yet.'
                : preparing
                  ? preparingText
                  : 'Waiting for the first update…'}
            </p>
          </div>
        ) : (
          <ul className="list-none divide-y divide-row-border p-0">
            {docs.map(([docId, d]) => {
              const inv = (d.invoiceId ? byId.get(d.invoiceId) : undefined) ?? byDoc.get(docId);
              const status = d.invoiceId ? (newest.get(d.invoiceId) ?? inv?.status) : undefined;
              const kind = KIND[d.kind ?? 'unknown'] ?? 'Document';
              // The file name when the list has it; before then the kind and a short document id.
              const who = inv?.invoiceNumber ?? inv?.vendorName;
              return (
                <GanttRow
                  key={docId}
                  title={inv?.filename ?? `${kind} ${docId.slice(-6)}`}
                  sub={
                    <>
                      {kind}
                      {who && ` · ${who}`}
                      {status && ` · ${STATUS_LABEL[status]}`}
                      {d.status === 'failed' && d.error && ` · ${d.error}`}
                    </>
                  }
                  stages={stagesFor(docId, d, live.events)}
                  action={
                    d.invoiceId ? (
                      <Link
                        to={`/queue/${d.invoiceId}`}
                        className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3.5 py-2 text-[12.5px] font-medium text-ink shadow-pill"
                      >
                        Inspect <ArrowUpRight aria-hidden="true" className="size-3.5" />
                      </Link>
                    ) : null
                  }
                />
              );
            })}
          </ul>
        )}
      </Card>

      {feed.length > 0 && (
        <Card className="p-6">
          <h3 className="mb-3 text-[15px] font-medium text-ink">Status changes</h3>
          <ul className="list-none space-y-2 p-0" aria-live="polite">
            {feed.map((f) => {
              const inv = byId.get(f.invoiceId);
              return (
                <li key={f.key} className="flex items-center gap-2 text-[13px] text-ink">
                  <span className="font-medium">
                    {inv?.vendorName ?? inv?.invoiceNumber ?? f.invoiceId}
                  </span>
                  <span className="text-ink-secondary">
                    is now {STATUS_LABEL[f.status].toLowerCase()}
                  </span>
                  {f.amountAtRiskPaise > 0 && (
                    <span className="text-ink-muted tabular-nums">
                      · {formatInr(f.amountAtRiskPaise)} at risk
                    </span>
                  )}
                  {f.afterRun && (
                    <StatusPill tone="neutral" icon={null}>
                      after the run
                    </StatusPill>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
