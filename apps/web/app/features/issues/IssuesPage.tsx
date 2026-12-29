import { ArrowUpRight, CheckCheck, Inbox, TriangleAlert } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button } from '../../components/ui/Button';
import { Card, DecisionHaloCard } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { Keycap } from '../../components/ui/Keycap';
import { Skeleton } from '../../components/ui/Skeleton';
import { useCurrentBatchId, useInvoiceDetail, useInvoiceList } from '../../data/hooks';
import { cn } from '../../lib/cn';
import { codeLabel, STATUS_LABEL } from '../../lib/codes';
import { useHotkeys } from '../../lib/keyboard';
import { formatDate, formatInr } from '../../lib/money';
import type { InvoiceListItem } from '../../lib/types';
import { DecisionCards } from './DecisionBar';
import { ExceptionCard } from './ExceptionCard';
import { sortExceptions } from './facts';

const NEEDS_DECISION = ['exception', 'failed', 'on_hold'];

const ROLE = { clerk: 'a clerk', manager: 'a manager', cfo: 'the CFO' } as const;

/** One white card: OPEN count, the invoices as three-line rows, and the keyboard hints (prototype). */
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
    <Card as="div" className="overflow-hidden">
      <div className="flex items-baseline justify-between gap-2 px-5 pt-5 pb-3">
        <Eyebrow>Open · {items.length}</Eyebrow>
        <span className="text-[12.5px] text-ink-secondary">Largest at risk first</span>
      </div>
      <nav aria-label="Invoices with issues">
        <ul className="border-t border-row-border">
          {items.map((i) => {
            const active = i.id === activeId;
            return (
              <li key={i.id} className="border-b border-row-border last:border-b-0">
                <button
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => onPick(i.id)}
                  className={cn(
                    'flex w-full items-start gap-3 px-5 py-4 text-left transition-colors duration-[120ms]',
                    active ? 'bg-variance-wash' : 'hover:bg-surface-subtle',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-flex size-[26px] shrink-0 items-center justify-center rounded-full border border-variance text-variance-ink"
                  >
                    <TriangleAlert className="size-3.5" strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span
                        className="truncate text-[14px] font-medium text-ink"
                        title={i.vendorName ?? 'Not in vendor master'}
                      >
                        {i.vendorName ?? 'Unknown vendor'}
                      </span>
                      <span className="shrink-0 text-[13px] font-medium tabular-nums text-ink">
                        {formatInr(i.amountAtRiskPaise)}
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-ink-muted">
                      <span className="font-medium text-variance-ink">
                        {i.status === 'on_hold' && 'On hold · '}
                        {codeLabel(i.exceptionCodes[0] ?? '')}
                        {i.exceptionCodes.length > 1 && ` +${i.exceptionCodes.length - 1}`}
                      </span>
                      {i.invoiceNumber && ` · ${i.invoiceNumber}`}
                    </span>
                    {i.requiredRole && (
                      <span className="mt-0.5 block text-[12.5px] text-ink-muted">
                        needs {ROLE[i.requiredRole]}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <p className="flex items-center gap-4 border-t border-row-border px-5 py-3 text-[12px] text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <Keycap tone="white">↑</Keycap>
          <Keycap tone="white">↓</Keycap> move
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Keycap tone="white">↵</Keycap> open full review
        </span>
      </p>
    </Card>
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

  const position = Math.max(
    0,
    queue.findIndex((i) => i.id === current?.id),
  );
  // The first open exception (blocking first) names what Concord suggests; "fix_field" is no decision.
  const firstOpen = detail.data
    ? sortExceptions(detail.data.exceptions).find((e) => e.status === 'open')
    : undefined;
  const suggestedAction =
    firstOpen && firstOpen.suggestedAction !== 'fix_field' ? firstOpen.suggestedAction : null;
  const navigate = useNavigate();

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
  const move = (by: number) => {
    const t = queue[Math.max(0, Math.min(queue.length - 1, position + by))];
    if (t) pick(t.id);
  };
  const moveRef = useRef(move);
  moveRef.current = move;
  const openId = current?.id ?? null;
  const keys = useMemo(
    () => [
      { key: 's', handler: () => canSkip && skipRef.current() },
      {
        key: 'ArrowDown',
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          moveRef.current(1);
        },
      },
      {
        key: 'ArrowUp',
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          moveRef.current(-1);
        },
      },
      {
        // Enter on a focused button or link keeps its own meaning; only a bare page opens the review.
        key: 'Enter',
        handler: (e: KeyboardEvent) => {
          if (e.target === document.body && openId) navigate(`/queue/${openId}`);
        },
      },
    ],
    [canSkip, openId, navigate],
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
        <aside className="sticky top-24">
          <Rail items={queue} activeId={current.id} onPick={pick} />
        </aside>

        <section aria-label="Selected invoice" className="pb-28">
          <DecisionHaloCard className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Eyebrow>
                Issue {position + 1} of {queue.length} ·{' '}
                {codeLabel(current.exceptionCodes[0] ?? '')}
                {current.status === 'on_hold' && ` · ${STATUS_LABEL.on_hold}`}
              </Eyebrow>
              <Link
                to={`/queue/${current.id}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-muted-pill px-4 text-[13px] font-medium text-ink"
              >
                Open full review <ArrowUpRight aria-hidden="true" className="size-4" />
              </Link>
            </div>
            <h2
              className="mt-3 text-[22px] font-medium tracking-[-0.02em] text-ink"
              title={current.vendorName ? undefined : 'Not in vendor master'}
            >
              {current.vendorName ?? 'Unknown vendor'}
            </h2>
            <p className="text-[13.5px] text-ink-secondary tabular-nums">
              {current.invoiceNumber ?? 'No number'}
              {current.invoiceDate && ` · ${formatDate(current.invoiceDate)}`}
              {current.totalPaise !== null && ` · ${formatInr(current.totalPaise)}`}
            </p>

            {detail.status === 'loading' && <Skeleton className="mt-6 h-64 w-full" />}
            {detail.status === 'unavailable' && (
              <EmptyState title="Exception details are not available yet">
                The invoice detail endpoint is not wired to the live API.
              </EmptyState>
            )}
            {detail.status === 'error' && (
              <EmptyState title="Could not load this invoice">{detail.error.message}</EmptyState>
            )}
            {detail.status === 'ready' && (
              <>
                <p className="mt-4 text-[12.5px] text-ink-muted">
                  {openCount} open exception{openCount === 1 ? '' : 's'}
                  {detail.data.exceptions.length > openCount &&
                    `, ${detail.data.exceptions.length - openCount} settled`}
                  . Blocking first.
                </p>
                <div className="mt-5 space-y-6">
                  {sortExceptions(detail.data.exceptions).map((ex, n) => (
                    <ExceptionCard
                      key={ex.id}
                      exception={ex}
                      item={current}
                      original={original}
                      bare={n === 0 ? 'first' : 'next'}
                    />
                  ))}
                </div>
              </>
            )}

            <div className="mt-6 border-t border-row-border pt-6">
              <DecisionCards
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
                  suggestedAction,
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
                  <Button size="lg" onClick={skip}>
                    Skip <Keycap tone="wash">S</Keycap>
                  </Button>
                }
              />
            </div>
          </DecisionHaloCard>
        </section>
      </div>
    </div>
  );
}
