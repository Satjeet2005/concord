import { ArrowUpRight, CheckCheck, Inbox } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { VendorAvatar } from '../../components/data/VendorAvatar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { Keycap } from '../../components/ui/Keycap';
import { Skeleton } from '../../components/ui/Skeleton';
import { StatusPill } from '../../components/ui/StatusPill';
import { useCurrentBatchId, useInvoiceDetail, useInvoiceList } from '../../data/hooks';
import { cn } from '../../lib/cn';
import { codeLabel, STATUS_LABEL } from '../../lib/codes';
import { useHotkeys } from '../../lib/keyboard';
import { formatDate, formatInr } from '../../lib/money';
import type { InvoiceListItem } from '../../lib/types';
import { DecisionBar } from './DecisionBar';
import { ExceptionCard } from './ExceptionCard';
import { sortExceptions } from './facts';

const NEEDS_DECISION = ['exception', 'failed', 'on_hold'];

function Rail({
  items,
  activeId,
  onPick,
}: {
  items: InvoiceListItem[];
  activeId: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <nav aria-label="Invoices with issues">
      <ul className="space-y-1.5">
        {items.map((i) => {
          const active = i.id === activeId;
          return (
            <li key={i.id}>
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => onPick(i.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left transition-colors duration-[120ms]',
                  active ? 'bg-surface shadow-card' : 'hover:bg-tray',
                )}
              >
                <VendorAvatar name={i.vendorName ?? '?'} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-ink">
                    {i.vendorName ?? 'Unknown vendor'}
                  </span>
                  <span className="block truncate text-[12px] text-ink-muted">
                    {i.status === 'on_hold' && 'On hold · '}
                    {codeLabel(i.exceptionCodes[0] ?? '')}
                    {i.exceptionCodes.length > 1 && ` +${i.exceptionCodes.length - 1}`}
                  </span>
                </span>
                <span className="text-[12.5px] tabular-nums text-ink-secondary">
                  {formatInr(i.amountAtRiskPaise)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function IssuesPage() {
  const { batchId, isFixture } = useCurrentBatchId();
  const list = useInvoiceList(batchId);
  const [params, setParams] = useSearchParams();
  const [skipped, setSkipped] = useState<string[]>([]);

  const all = list.data?.items ?? [];
  const queue = useMemo(
    () =>
      all
        .filter((i) => NEEDS_DECISION.includes(i.status))
        .sort((a, b) => b.amountAtRiskPaise - a.amountAtRiskPaise),
    [all],
  );
  const wanted = params.get('invoice');
  const current =
    queue.find((i) => i.id === wanted) ??
    queue.find((i) => !skipped.includes(i.id)) ??
    queue[0] ??
    null;
  const detail = useInvoiceDetail(current?.id ?? null);

  const original = useMemo(() => {
    const dup = detail.data?.exceptions.find((e) => e.code === 'DUPLICATE_INVOICE');
    const id = dup?.facts.duplicateOf;
    return typeof id === 'string' ? (all.find((i) => i.id === id) ?? null) : null;
  }, [detail.data, all]);

  const openCount = detail.data?.exceptions.filter((e) => e.status === 'open').length ?? 0;

  const pick = (id: string) => setParams({ invoice: id }, { replace: true });
  const next = (from: InvoiceListItem) => {
    const rest = queue.filter((i) => i.id !== from.id && !skipped.includes(i.id));
    const target = rest[0] ?? queue.find((i) => i.id !== from.id);
    if (target) pick(target.id);
  };

  const skip = () => {
    if (!current) return;
    setSkipped((s) => [...s, current.id]);
    next(current);
  };
  const skipRef = useRef(skip);
  skipRef.current = skip;
  const canSkip = current !== null;
  const keys = useMemo(
    () => [{ key: 's', handler: () => canSkip && skipRef.current() }],
    [canSkip],
  );
  useHotkeys(keys);

  if (list.status === 'loading') {
    return (
      <div aria-busy="true" className="grid grid-cols-[320px_1fr] gap-6">
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (list.status === 'unavailable' || list.status === 'error') {
    return (
      <Card>
        <EmptyState
          icon={Inbox}
          title={list.status === 'error' ? 'Could not load the issues' : 'No batch yet'}
          action={
            list.status === 'error' ? (
              <Button onClick={list.reload}>Try again</Button>
            ) : (
              <Link to="/drop" className="text-[13.5px] font-medium text-action-ink underline">
                Go to Drop
              </Link>
            )
          }
        >
          {list.status === 'error'
            ? list.error.message
            : 'Upload invoices to see their exceptions.'}
        </EmptyState>
      </Card>
    );
  }
  if (queue.length === 0 || !current) {
    return (
      <Card>
        <EmptyState icon={CheckCheck} title="Nothing needs your call">
          Every invoice in this batch is ready, decided or still being processed.
        </EmptyState>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {isFixture && (
        <p
          role="note"
          className="rounded-full bg-variance-wash px-4 py-2 text-center text-[12.5px] text-variance-ink"
        >
          Showing generator fixtures, not live data. Explanations are placeholders.
        </p>
      )}
      <div className="grid grid-cols-[320px_1fr] items-start gap-6">
        <aside className="sticky top-6 space-y-3">
          <Eyebrow>
            {queue.length} need{queue.length === 1 ? 's' : ''} a decision
          </Eyebrow>
          <Rail items={queue} activeId={current.id} onPick={pick} />
        </aside>

        <section aria-label="Selected invoice" className="space-y-4 pb-28">
          <Card className="flex flex-wrap items-center justify-between gap-3 p-6">
            <div>
              <h2 className="text-[22px] font-medium tracking-[-0.02em] text-ink">
                {current.vendorName ?? 'Unknown vendor'}
              </h2>
              <p className="text-[13px] text-ink-muted">
                {current.invoiceNumber ?? 'No number'}
                {current.invoiceDate && ` · ${formatDate(current.invoiceDate)}`}
                {current.totalPaise !== null && ` · ${formatInr(current.totalPaise)}`}
              </p>
            </div>
            {current.status === 'on_hold' && (
              <StatusPill tone="neutral" icon={null}>
                {STATUS_LABEL.on_hold}
              </StatusPill>
            )}
            <Link
              to={`/queue/${current.id}`}
              className="inline-flex items-center gap-1 text-[13.5px] font-medium text-action-ink"
            >
              Open full review <ArrowUpRight aria-hidden="true" className="size-4" />
            </Link>
          </Card>

          {detail.status === 'loading' && <Skeleton className="h-64 w-full" />}
          {detail.status === 'unavailable' && (
            <Card>
              <EmptyState title="Exception details are not available yet">
                The invoice detail endpoint is not wired to the live API.
              </EmptyState>
            </Card>
          )}
          {detail.status === 'error' && (
            <Card>
              <EmptyState title="Could not load this invoice">{detail.error.message}</EmptyState>
            </Card>
          )}
          {detail.status === 'ready' && (
            <>
              <p className="px-1 text-[12.5px] text-ink-muted">
                {openCount} open exception{openCount === 1 ? '' : 's'}
                {detail.data.exceptions.length > openCount &&
                  `, ${detail.data.exceptions.length - openCount} settled`}
                . Blocking first.
              </p>
              {sortExceptions(detail.data.exceptions).map((ex) => (
                <ExceptionCard key={ex.id} exception={ex} item={current} original={original} />
              ))}
            </>
          )}
        </section>
      </div>

      <DecisionBar
        // Until the detail is here core cannot tell waive or credit note: nothing is offered.
        disabled={detail.status !== 'ready'}
        target={{
          id: current.id,
          status: current.status,
          requiredRole: current.requiredRole,
          amountAtRiskPaise: current.amountAtRiskPaise,
          totalPaise: current.totalPaise,
          holdReason: detail.data?.holdReason ?? null,
          exceptions: detail.data?.exceptions ?? [],
          label: current.vendorName ?? 'Invoice',
        }}
        onStale={() => {
          list.reload();
          detail.reload();
        }}
        onDecided={() => {
          next(current);
          list.reload();
        }}
        extra={
          <Button onClick={skip}>
            Skip <Keycap>S</Keycap>
          </Button>
        }
      />
    </div>
  );
}
