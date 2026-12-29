import { ROLE_ORDER } from '@concord/contracts';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Inbox,
  Layers,
  Pause,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { DataTable } from '../../components/data/DataTable';
import { Metric } from '../../components/data/Metric';
import { VendorAvatar } from '../../components/data/VendorAvatar';
import {
  WaffleBar,
  type WaffleKind,
  WaffleLegend,
  waffleKindOf,
} from '../../components/data/WaffleBar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Keycap } from '../../components/ui/Keycap';
import { Modal } from '../../components/ui/Overlay';
import { Popover } from '../../components/ui/Popover';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../components/ui/Toast';
import { useCurrentBatchId, useDecision, useInvoiceList } from '../../data/hooks';
import { OPEN_STATUSES } from '../../lib/codes';
import { downloadText, queueCsv } from '../../lib/csv';
import { useHotkeys } from '../../lib/keyboard';
import { formatDate, formatInr } from '../../lib/money';
import { useSession } from '../../lib/session';
import type { InvoiceListItem, InvoiceStatus } from '../../lib/types';
import { WhyItWaits } from './WhyItWaits';

/** Ready rows shown before "Show N more" (the prototype folds its held group the same way). */
const READY_SHOWN = 5;

type Tab = 'needs' | 'approved' | 'all';
type SortKey = 'risk' | 'date' | 'total';

const SORTS: Record<
  SortKey,
  { label: string; cmp: (a: InvoiceListItem, b: InvoiceListItem) => number }
> = {
  risk: { label: 'Amount at risk', cmp: (a, b) => b.amountAtRiskPaise - a.amountAtRiskPaise },
  date: {
    label: 'Invoice date, oldest first',
    cmp: (a, b) => (a.invoiceDate ?? '9999').localeCompare(b.invoiceDate ?? '9999'),
  },
  total: { label: 'Invoice total', cmp: (a, b) => (b.totalPaise ?? 0) - (a.totalPaise ?? 0) },
};

type Group = { key: string; title: string; hint: string; statuses: InvoiceStatus[] };
const GROUPS: Group[] = [
  {
    key: 'issues',
    title: 'Issues',
    hint: 'Need your call: open each to decide',
    statuses: ['exception', 'failed', 'on_hold'],
  },
  {
    key: 'ready',
    title: 'Ready',
    hint: 'Matched and within policy: approve in bulk',
    statuses: ['ready'],
  },
  {
    key: 'done',
    title: 'Decided',
    hint: 'Approved or rejected',
    statuses: ['approved', 'rejected'],
  },
  {
    key: 'progress',
    title: 'In progress',
    hint: 'Still being read and matched',
    statuses: ['received', 'extracted', 'validated', 'matched'],
  },
];
const TAB_GROUPS: Record<Tab, string[]> = {
  needs: ['issues', 'ready'],
  approved: ['done'],
  all: ['issues', 'ready', 'done', 'progress'],
};

function Checkbox({
  checked,
  onChange,
  label,
  disabled,
  hint,
  showLabel,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean | undefined;
  hint?: string | undefined;
  showLabel?: boolean;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2" title={hint}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-[18px] cursor-pointer rounded-[5px] border-card-border accent-action-cta disabled:cursor-not-allowed disabled:opacity-40"
      />
      <span className={showLabel ? undefined : 'sr-only'}>{label}</span>
    </label>
  );
}

export function QueuePage() {
  const { batchId } = useCurrentBatchId();
  const list = useInvoiceList(batchId);
  const { decide } = useDecision();
  const { role, reportError } = useSession();
  const { toast } = useToast();

  const [tab, setTab] = useState<Tab>('needs');
  const [sort, setSort] = useState<SortKey>('risk');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const startedAt = useRef<number | null>(null);

  const items = list.status === 'ready' ? list.data.items : [];
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const canAct = useCallback(
    (i: InvoiceListItem) =>
      i.requiredRole === null || ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(i.requiredRole),
    [role],
  );

  // Drop selections that are no longer eligible (decided elsewhere, role switched).
  useEffect(() => {
    setSelected((s) => {
      const keep = new Set(
        [...s].filter((id) => {
          const i = byId.get(id);
          return i && i.status === 'ready';
        }),
      );
      return keep.size === s.size ? s : keep;
    });
  }, [byId]);

  const counts = useMemo(() => {
    const c = { needs: 0, approved: 0 };
    for (const i of items) {
      if (OPEN_STATUSES.includes(i.status)) c.needs++;
      if (i.status === 'approved') c.approved++;
    }
    return c;
  }, [items]);
  const sum = (xs: InvoiceListItem[], f: (i: InvoiceListItem) => number) =>
    xs.reduce((n, i) => n + f(i), 0);
  const selectedItems = [...selected]
    .map((id) => byId.get(id))
    .filter((i): i is InvoiceListItem => !!i);
  const selectedTotal = sum(selectedItems, (i) => i.totalPaise ?? 0);

  const toggle = (id: string, on: boolean) => {
    if (on && selected.size === 0) startedAt.current = Date.now();
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  };

  async function run(action: 'approve' | 'hold', why?: string) {
    setBusy(true);
    const reviewMs = startedAt.current ? Date.now() - startedAt.current : 0;
    let done = 0;
    const failures: unknown[] = [];
    for (const i of selectedItems) {
      try {
        await decide(i.id, {
          action,
          ...(why ? { reason: why } : {}),
          reviewMs,
          expectedStatus: i.status,
        });
        done++;
      } catch (e) {
        failures.push(e);
      }
    }
    setBusy(false);
    setConfirm(false);
    setHoldOpen(false);
    setHoldReason('');
    setSelected(new Set());
    if (done > 0)
      toast(
        `${done} invoice${done === 1 ? '' : 's'} ${action === 'approve' ? 'approved' : 'put on hold'}`,
        'success',
      );
    // One toast for the first failure kind (403 or 409 usually repeats), plus the count.
    if (failures.length > 0) {
      const msg = reportError(failures[0]);
      if (failures.length > 1)
        toast(`${failures.length} invoices were not changed. ${msg}`, 'error');
    }
    list.reload();
  }

  const [showAllReady, setShowAllReady] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [holdReason, setHoldReason] = useState('');
  const needHigher = selectedItems.filter((i) => !canAct(i)).length;
  const runRef = useRef(run);
  runRef.current = run;
  const hasSelection = selected.size > 0;
  const keys = useMemo(
    () => [
      { key: 'a', handler: () => hasSelection && needHigher === 0 && setConfirm(true) },
      { key: 'h', handler: () => hasSelection && setHoldOpen(true) },
    ],
    [hasSelection, needHigher],
  );
  useHotkeys(keys);

  // Views -------------------------------------------------------------------------------------
  if (list.status === 'loading') {
    return (
      <div aria-busy="true" className="space-y-4">
        <Card className="space-y-4 p-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-7 w-full" />
        </Card>
        <Card className="space-y-3 p-6">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </Card>
      </div>
    );
  }
  if (list.status === 'unavailable') {
    return (
      <Card>
        <EmptyState
          icon={Inbox}
          title="No batch yet"
          action={
            <Link
              to="/drop"
              className="inline-flex h-11 items-center rounded-full bg-action-cta px-5 text-[13.5px] font-medium text-ink-inverse shadow-cta"
            >
              Go to Drop
            </Link>
          }
        >
          Upload invoices or load the sample batch to see them here.
        </EmptyState>
      </Card>
    );
  }
  if (list.status === 'error') {
    return (
      <Card>
        <EmptyState
          icon={TriangleAlert}
          title="Could not load the queue"
          action={<Button onClick={list.reload}>Try again</Button>}
        >
          {reportErrorText(list.error)}
        </EmptyState>
      </Card>
    );
  }

  const total = sum(items, (i) => i.totalPaise ?? 0);
  const atRisk = sum(items, (i) => i.amountAtRiskPaise);
  const blocks = items.map((i) => waffleKindOf(i.status));
  const n = (k: WaffleKind) => blocks.filter((b) => b === k).length;
  const sumKind = (k: WaffleKind) =>
    sum(
      items.filter((i) => waffleKindOf(i.status) === k),
      (i) => i.totalPaise ?? 0,
    );
  const visible = GROUPS.filter((g) => TAB_GROUPS[tab].includes(g.key))
    .map((g) => ({
      ...g,
      rows: items.filter((i) => g.statuses.includes(i.status)).sort(SORTS[sort].cmp),
    }))
    .filter((g) => g.rows.length > 0);
  const allReady = items.filter((i) => i.status === 'ready');

  const columnsFor = (g: Group) => [
    {
      id: 'select',
      width: '64px',
      header: <span className="sr-only">Select</span>,
      cell: (i: InvoiceListItem) =>
        g.key === 'ready' ? (
          <Checkbox
            checked={selected.has(i.id)}
            onChange={(v) => toggle(i.id, v)}
            label={`Select ${i.vendorName ?? 'invoice'} ${i.invoiceNumber ?? ''}`}
            hint={canAct(i) ? undefined : `Approving needs ${i.requiredRole}; you can still hold`}
          />
        ) : g.key === 'issues' ? (
          <span
            aria-hidden="true"
            className="inline-flex size-[26px] items-center justify-center rounded-full border border-variance text-variance-ink"
          >
            <TriangleAlert className="size-3.5" strokeWidth={1.75} />
          </span>
        ) : null,
    },
    {
      id: 'vendor',
      header: 'Vendor',
      cell: (i: InvoiceListItem) => (
        <span className="flex min-w-0 items-center gap-3">
          <span title={i.vendorName ? undefined : 'Not in vendor master'}>
            <VendorAvatar name={i.vendorName ?? '?'} />
          </span>
          <Link
            to={`/queue/${i.id}`}
            data-row-action
            title={i.vendorName ?? 'Not in vendor master'}
            className="min-w-0 rounded-[6px] text-left font-medium text-ink"
          >
            <span className="block truncate">{i.vendorName ?? 'Unknown vendor'}</span>
            <span className="block truncate text-[12.5px] font-normal text-ink-muted">
              {i.invoiceNumber ?? i.filename}
            </span>
          </Link>
        </span>
      ),
    },
    {
      id: 'amount',
      width: '150px',
      header: 'Amount',
      align: 'right' as const,
      cell: (i: InvoiceListItem) => (i.totalPaise === null ? '—' : formatInr(i.totalPaise)),
    },
    {
      id: 'date',
      width: '150px',
      header: 'Invoice date',
      cell: (i: InvoiceListItem) => (i.invoiceDate ? formatDate(i.invoiceDate) : '—'),
    },
    {
      id: 'why',
      width: '300px',
      header: 'Why it waits',
      cell: (i: InvoiceListItem) => <WhyItWaits item={i} />,
    },
    {
      id: 'go',
      width: '56px',
      header: <span className="sr-only">Open</span>,
      align: 'right' as const,
      cell: () => <ChevronRight aria-hidden="true" className="ml-auto size-4 text-ink-faint" />,
    },
  ];

  return (
    <div className="flex flex-col gap-4 pb-28">
      {list.isFixture && (
        <p
          role="note"
          className="rounded-full bg-variance-wash px-4 py-1.5 text-center text-[12px] text-variance-ink"
        >
          Showing generator fixtures, not live data
        </p>
      )}
      <Card className="p-6">
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-2">
          <div className="flex items-end gap-6">
            <Metric
              size="hero"
              label="Batch · invoices in"
              value={`${items.length} invoice${items.length === 1 ? '' : 's'}`}
            />
            <p className="pb-1 text-[16px] text-ink-secondary tabular-nums">{formatInr(total)}</p>
          </div>
          <p className="pb-1 text-[13.5px] text-ink-secondary tabular-nums">
            {formatInr(atRisk)} at risk across open exceptions
          </p>
        </div>
        <div className="mt-4">
          <WaffleBar blocks={blocks} label="Batch" />
        </div>
        <div className="mt-3">
          <WaffleLegend
            items={[
              {
                kind: 'approved',
                label: 'Approved',
                amount: formatInr(sumKind('approved')),
                count: n('approved'),
              },
              {
                kind: 'held',
                label: 'Ready',
                amount: formatInr(sumKind('held')),
                count: n('held'),
              },
              {
                kind: 'issue',
                label: 'Issues',
                amount: formatInr(sumKind('issue')),
                count: n('issue'),
              },
              { kind: 'pending', label: 'Waiting or in progress', count: n('pending') },
            ]}
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
          <SegmentedControl
            label="Queue filter"
            value={tab}
            onChange={setTab}
            segments={[
              { value: 'needs', label: 'Needs you', count: counts.needs },
              { value: 'approved', label: 'Approved', count: counts.approved },
              { value: 'all', label: 'All', count: items.length },
            ]}
          />
          <div className="flex items-center gap-3">
            <Popover
              label="Sort"
              align="right"
              trigger={({ props }) => (
                <Button
                  {...props}
                  icon={<SlidersHorizontal aria-hidden="true" className="size-4" />}
                >
                  Sort: {SORTS[sort].label}
                </Button>
              )}
            >
              <div role="radiogroup" aria-label="Sort by" className="flex flex-col">
                {(Object.keys(SORTS) as SortKey[]).map((k) => (
                  // biome-ignore lint/a11y/useSemanticElements: menu-style radio rows
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={k === sort}
                    onClick={() => setSort(k)}
                    className="rounded-[10px] px-3 py-2 text-left text-[13.5px] text-ink hover:bg-surface-subtle aria-checked:font-medium"
                  >
                    {SORTS[k].label}
                  </button>
                ))}
              </div>
            </Popover>
            <Button
              icon={<Download aria-hidden="true" className="size-4" />}
              onClick={() => downloadText('concord-invoice-queue.csv', queueCsv(items))}
            >
              Export
            </Button>
          </div>
        </div>

        {visible.length === 0 ? (
          <EmptyState
            icon={Layers}
            title={
              tab === 'needs'
                ? 'Nothing needs you'
                : tab === 'approved'
                  ? 'Nothing approved yet'
                  : 'No invoices in this batch'
            }
          >
            {tab === 'needs'
              ? 'Every invoice in this batch has been decided.'
              : 'Invoices appear here as they are decided.'}
          </EmptyState>
        ) : (
          visible.map((g, gi) => (
            <section key={g.key} aria-labelledby={`grp-${g.key}`}>
              <div className="flex items-center justify-between gap-4 border-b border-row-border bg-surface px-6 py-4">
                <h2 id={`grp-${g.key}`} className="text-[13px] text-ink-secondary">
                  <span className="mr-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted">
                    {g.title} · {g.rows.length}
                  </span>
                  {g.hint}
                </h2>
                {g.key === 'ready' && allReady.length > 0 && (
                  <span className="text-[13px] font-medium text-action-ink">
                    <Checkbox
                      showLabel
                      checked={allReady.every((i) => selected.has(i.id))}
                      onChange={(v) => {
                        if (v && selected.size === 0) startedAt.current = Date.now();
                        setSelected(v ? new Set(allReady.map((i) => i.id)) : new Set());
                      }}
                      label={`Select all ready (${allReady.length})`}
                    />
                  </span>
                )}
              </div>
              <DataTable
                caption={`${g.title} invoices`}
                columns={columnsFor(g)}
                data={
                  g.key === 'ready'
                    ? g.rows.slice(0, showAllReady ? undefined : READY_SHOWN)
                    : g.rows
                }
                getRowId={(i) => i.id}
                hideHeader={gi > 0}
              />
              {g.key === 'ready' && g.rows.length > READY_SHOWN && (
                <div className="border-t border-row-border px-6 py-4">
                  <button
                    type="button"
                    aria-expanded={showAllReady}
                    onClick={() => setShowAllReady((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-action-ink"
                  >
                    {showAllReady
                      ? 'Show fewer ready invoices'
                      : `Show ${g.rows.length - READY_SHOWN} more ready invoices`}
                    <ChevronDown
                      aria-hidden="true"
                      className={`size-4 ${showAllReady ? 'rotate-180' : ''}`}
                    />
                  </button>
                </div>
              )}
            </section>
          ))
        )}
        {list.status === 'ready' && list.data.nextCursor && (
          <div className="border-t border-row-border p-4 text-center">
            <Button onClick={list.loadMore} disabled={list.loadingMore}>
              {list.loadingMore ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )}
      </Card>

      {selected.size > 0 && (
        <section
          aria-label="Selected invoices"
          className="fixed right-8 bottom-6 left-[calc(82px+2rem)] z-30 flex items-center justify-between gap-4 rounded-card bg-surface px-6 py-4 shadow-sticky"
        >
          <div>
            <p className="text-[26px] font-medium tracking-[-0.025em] tabular-nums text-ink">
              {formatInr(selectedTotal)}
            </p>
            <p className="text-[13px] text-ink-secondary">
              {selected.size} selected
              {needHigher > 0 &&
                ` · ${needHigher} need${needHigher === 1 ? 's' : ''} a higher role to approve; you can still hold`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              size="lg"
              disabled={busy}
              onClick={() => setHoldOpen(true)}
              aria-keyshortcuts="H"
              icon={<Pause aria-hidden="true" className="size-4" />}
              keyHint={<Keycap tone="wash">H</Keycap>}
            >
              Hold
            </Button>
            <Button
              size="lg"
              variant="cta"
              disabled={busy || needHigher > 0}
              onClick={() => setConfirm(true)}
              aria-keyshortcuts="A"
              keyHint={<Keycap>A</Keycap>}
            >
              Approve {selected.size} invoice{selected.size === 1 ? '' : 's'}
            </Button>
          </div>
        </section>
      )}

      <Modal
        open={holdOpen}
        onClose={() => setHoldOpen(false)}
        title={`Hold ${selected.size} invoice${selected.size === 1 ? '' : 's'}?`}
        description="Held invoices wait until someone releases them. Say why."
      >
        <div className="space-y-4 p-6">
          <label className="block text-[13px] text-ink-secondary">
            Reason
            <textarea
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              rows={3}
              maxLength={500}
              className="mt-1 w-full rounded-[12px] border border-row-border bg-surface p-3 text-[14px] text-ink"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setHoldOpen(false)}>Cancel</Button>
            <Button
              variant="cta"
              disabled={busy || holdReason.trim() === ''}
              onClick={() => void run('hold', holdReason.trim())}
            >
              Hold
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Approve ${selected.size} invoice${selected.size === 1 ? '' : 's'}?`}
        description={`${formatInr(selectedTotal)} in total. Each is ready and within policy.`}
      >
        <div className="flex justify-end gap-2 p-6">
          <Button onClick={() => setConfirm(false)}>Cancel</Button>
          <Button variant="cta" disabled={busy} onClick={() => void run('approve')}>
            {busy ? 'Approving…' : 'Approve'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function reportErrorText(e: Error): ReactNode {
  return e.message || 'Something went wrong.';
}
