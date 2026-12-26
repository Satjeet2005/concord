import { ROLE_ORDER } from '@concord/contracts';
import { ArrowUpRight, CheckCheck, Inbox } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { VendorAvatar } from '../../components/data/VendorAvatar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { Keycap } from '../../components/ui/Keycap';
import { Modal } from '../../components/ui/Overlay';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../components/ui/Toast';
import { useCurrentBatchId, useDecision, useInvoiceDetail, useInvoiceList } from '../../data/hooks';
import { cn } from '../../lib/cn';
import { codeLabel } from '../../lib/codes';
import { useHotkeys } from '../../lib/keyboard';
import { formatDate, formatInr } from '../../lib/money';
import { useSession } from '../../lib/session';
import type { DecisionAction, InvoiceListItem } from '../../lib/types';
import { ExceptionCard } from './ExceptionCard';

const ROLE_WORDS = { clerk: 'a clerk', manager: 'a manager', cfo: 'the CFO' } as const;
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
  const { role, reportError } = useSession();
  const { toast } = useToast();
  const { batchId, isFixture } = useCurrentBatchId();
  const list = useInvoiceList(batchId);
  const { decide } = useDecision();
  const [params, setParams] = useSearchParams();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const openedAt = useRef(Date.now());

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

  // The review clock restarts for each invoice shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the id is the trigger
  useEffect(() => {
    openedAt.current = Date.now();
  }, [current?.id]);

  const original = useMemo(() => {
    const dup = detail.data?.exceptions.find((e) => e.code === 'DUPLICATE_INVOICE');
    const id = dup?.facts.duplicateOf;
    return typeof id === 'string' ? (all.find((i) => i.id === id) ?? null) : null;
  }, [detail.data, all]);

  const allowed =
    current?.requiredRole != null &&
    ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(current.requiredRole);
  const wantsCredit = detail.data?.exceptions.some(
    (e) => e.status === 'open' && e.suggestedAction === 'request_credit_note',
  );

  const pick = (id: string) => setParams({ invoice: id }, { replace: true });
  const next = (from: InvoiceListItem) => {
    const rest = queue.filter((i) => i.id !== from.id && !skipped.includes(i.id));
    const target = rest[0] ?? queue.find((i) => i.id !== from.id);
    if (target) pick(target.id);
  };

  async function act(action: DecisionAction, why?: string) {
    if (!current) return;
    setBusy(true);
    try {
      await decide(current.id, {
        action,
        ...(why ? { reason: why } : {}),
        reviewMs: Date.now() - openedAt.current,
        expectedStatus: current.status,
      });
      const words = {
        approve: 'approved',
        hold: 'put on hold',
        reject: 'rejected',
        request_credit_note: 'sent back for a credit note',
      } as const;
      toast(`${current.vendorName ?? 'Invoice'} ${words[action]}`, 'success');
      next(current);
      list.reload();
    } catch (e) {
      toast(reportError(e), 'error');
    } finally {
      setBusy(false);
      setConfirm(null);
      setReason('');
    }
  }

  const actRef = useRef(act);
  actRef.current = act;
  const skip = () => {
    if (!current) return;
    setSkipped((s) => [...s, current.id]);
    next(current);
  };
  const skipRef = useRef(skip);
  skipRef.current = skip;
  const canDecide = current !== null && !busy;
  const keys = useMemo(
    () => [
      { key: 's', handler: () => canDecide && skipRef.current() },
      { key: 'r', handler: () => canDecide && setConfirm('reject') },
    ],
    [canDecide],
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
          {detail.status === 'ready' &&
            detail.data.exceptions.map((ex) => (
              <ExceptionCard key={ex.id} exception={ex} item={current} original={original} />
            ))}
        </section>
      </div>

      <section
        aria-label="Decision"
        className="fixed right-8 bottom-6 left-[calc(82px+2rem)] z-30 flex items-center justify-between gap-4 rounded-card bg-surface px-6 py-4 shadow-sticky"
      >
        <p className="text-[13px] text-ink-secondary">
          {allowed
            ? `${formatInr(current.amountAtRiskPaise)} at risk`
            : `Approving needs ${current.requiredRole ? ROLE_WORDS[current.requiredRole] : 'a higher role'}`}
        </p>
        <div className="flex items-center gap-2">
          <Button onClick={skip} disabled={busy}>
            Skip <Keycap>S</Keycap>
          </Button>
          <Button onClick={() => void act('hold')} disabled={busy}>
            Hold
          </Button>
          {wantsCredit && (
            <Button onClick={() => void act('request_credit_note')} disabled={busy}>
              Ask for credit note
            </Button>
          )}
          <Button onClick={() => setConfirm('reject')} disabled={busy}>
            Reject <Keycap>R</Keycap>
          </Button>
          <Button
            variant="cta"
            disabled={busy || !allowed}
            onClick={() => setConfirm('approve')}
            title={
              allowed || !current.requiredRole
                ? undefined
                : `Needs ${ROLE_WORDS[current.requiredRole]}`
            }
          >
            Approve as billed
          </Button>
        </div>
      </section>

      <Modal
        open={confirm === 'reject'}
        onClose={() => setConfirm(null)}
        title="Reject this invoice?"
        description="The vendor's invoice is marked rejected. Say why so the next person knows."
      >
        <div className="space-y-4 p-6">
          <label className="block text-[13px] text-ink-secondary">
            Reason
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              className="mt-1 w-full rounded-[12px] border border-row-border bg-surface p-3 text-[14px] text-ink"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button
              variant="cta"
              disabled={busy || reason.trim() === ''}
              onClick={() => void act('reject', reason.trim())}
            >
              Reject
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={confirm === 'approve'}
        onClose={() => setConfirm(null)}
        title="Approve as billed?"
        description={`${formatInr(current.amountAtRiskPaise)} is at risk across the open exceptions. Approving pays the invoice as printed.`}
      >
        <div className="flex justify-end gap-2 p-6">
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="cta" disabled={busy} onClick={() => void act('approve')}>
            Approve
          </Button>
        </div>
      </Modal>
    </div>
  );
}
