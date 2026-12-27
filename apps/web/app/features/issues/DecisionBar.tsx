import type { HoldReason } from '@concord/core';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Keycap } from '../../components/ui/Keycap';
import { Modal } from '../../components/ui/Overlay';
import { useToast } from '../../components/ui/Toast';
import { useDecision } from '../../data/hooks';
import { STATUS_LABEL } from '../../lib/codes';
import { availableDecisions } from '../../lib/decisions';
import { ApiError } from '../../lib/http';
import { useHotkeys } from '../../lib/keyboard';
import { formatInr } from '../../lib/money';
import { useSession } from '../../lib/session';
import type { DecisionAction, InvoiceStatus, Role } from '../../lib/types';

const DONE = {
  approve: 'approved',
  hold: 'put on hold',
  reject: 'rejected',
  request_credit_note: 'sent back for a credit note',
  release: 'released',
} as const;

const ACTION_OF = {
  approve: 'approve',
  reject: 'reject',
  hold: 'hold',
  credit: 'request_credit_note',
  release: 'release',
} as const;
const REASON_TITLE = {
  approve: 'Approve and waive the block?',
  reject: 'Reject this invoice?',
  hold: 'Hold this invoice?',
  credit: 'Ask for a credit note?',
  release: 'Release this hold?',
} as const;
const REASON_BUTTON = {
  approve: 'Approve',
  reject: 'Reject',
  hold: 'Hold',
  credit: 'Ask for credit note',
  release: 'Release',
} as const;

export type DecisionTarget = {
  id: string;
  status: InvoiceStatus;
  requiredRole: Role | null;
  amountAtRiskPaise: number;
  totalPaise: number | null;
  /** Why an on-hold invoice is held: core lets a person release their own hold, not a receipt hold. */
  holdReason?: HoldReason | null;
  /** The invoice's exceptions: core decides waive and credit-note availability from them. */
  exceptions: {
    id: string;
    code: string;
    severity: 'block' | 'review';
    status: 'open' | 'resolved' | 'waived';
  }[];
  label: string;
};

/**
 * The real decision actions (G5): hold (open to every role: stopping a payment is never blocked), reject with a reason, ask for a credit note when an open
 * exception suggests it, and approve as billed (role-gated). Shared by Issues and Review. Each shows
 * the amount at risk from the API and computes no new total.
 */
export function DecisionBar({
  target,
  extra,
  onDecided,
  onStale,
  disabled,
}: {
  target: DecisionTarget;
  extra?: ReactNode;
  onDecided: (action: DecisionAction) => void;
  /** The server said the invoice moved on (409) or something else failed: refetch what is shown. */
  onStale?: () => void;
  disabled?: boolean;
}) {
  const { role, reportError } = useSession();
  const { toast } = useToast();
  const { decide } = useDecision();
  const [confirm, setConfirm] = useState<
    'approve' | 'reject' | 'hold' | 'credit' | 'release' | null
  >(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const openedAt = useRef(Date.now());
  // biome-ignore lint/correctness/useExhaustiveDependencies: the id is the trigger
  useEffect(() => {
    openedAt.current = Date.now();
    setStale(false);
  }, [target.id]);

  // What core's decide() allows this role to do from this status (see lib/decisions.ts).
  const avail = availableDecisions({
    status: target.status,
    requiredRole: target.requiredRole,
    totalPaise: target.totalPaise,
    holdReason: target.holdReason,
    exceptions: target.exceptions,
    role,
  });
  // Approving past an open blocking exception is a waiver (core says so when it allows it; for a role
  // it blocks, the label should still say what the button would do).
  const waives =
    avail.approve.state === 'allowed'
      ? avail.approve.waive
      : avail.approve.state === 'blocked' &&
        target.exceptions.some((e) => e.status === 'open' && e.severity === 'block');
  const nothingToDo = ['approve', 'hold', 'reject'].every(
    (a) => avail[a as 'approve'].state === 'hidden',
  );
  const blockedReason = Object.values(avail).find((a) => a.state === 'blocked')?.reason ?? null;

  async function act(action: DecisionAction, why?: string) {
    setBusy(true);
    try {
      await decide(target.id, {
        action,
        ...(why ? { reason: why } : {}),
        reviewMs: Date.now() - openedAt.current,
        expectedStatus: target.status,
      });
      toast(`${target.label} ${DONE[action]}`, 'success');
      onDecided(action);
    } catch (e) {
      // 409: someone else (or a rule) moved the invoice on. That is not an error to report.
      if (e instanceof ApiError && e.status === 409) setStale(true);
      else reportError(e);
      onStale?.();
    } finally {
      setBusy(false);
      setConfirm(null);
      setReason('');
    }
  }

  /** One action button from core's verdict: absent, disabled with core's reason, or live. */
  const btn = (action: DecisionAction, label: ReactNode, onClick: () => void, variant?: 'cta') => {
    const a = avail[action];
    if (a.state === 'hidden') return null;
    return (
      <Button
        {...(variant ? { variant } : {})}
        onClick={onClick}
        disabled={busy || disabled || stale || a.state === 'blocked'}
        {...(a.state === 'blocked' ? { title: a.reason } : {})}
      >
        {label}
      </Button>
    );
  };

  const canKey = !busy && !disabled && avail.reject.state === 'allowed';
  const keys = useMemo(
    () => [{ key: 'r', handler: () => canKey && setConfirm('reject') }],
    [canKey],
  );
  useHotkeys(keys);

  return (
    <>
      <section
        aria-label="Decision"
        className="fixed right-8 bottom-6 left-[calc(82px+2rem)] z-30 flex items-center justify-between gap-4 rounded-card bg-surface px-6 py-4 shadow-sticky"
      >
        <p className="text-[13px] text-ink-secondary" role={stale ? 'alert' : undefined}>
          {stale
            ? 'This invoice changed since you opened it.'
            : nothingToDo
              ? `A ${STATUS_LABEL[target.status].toLowerCase()} invoice has no decision left.`
              : (blockedReason ??
                (target.status === 'on_hold'
                  ? 'On hold. The only decision left is reject.'
                  : `${formatInr(target.amountAtRiskPaise)} at risk`))}
        </p>
        <div className="flex items-center gap-2">
          {stale && (
            <Button
              onClick={() => {
                setStale(false);
                onStale?.();
              }}
            >
              Refresh
            </Button>
          )}
          {extra}
          {btn('release', 'Release hold', () => setConfirm('release'))}
          {btn('hold', 'Hold', () => setConfirm('hold'))}
          {btn('request_credit_note', 'Ask for credit note', () => setConfirm('credit'))}
          {btn(
            'reject',
            <>
              Reject <Keycap>R</Keycap>
            </>,
            () => setConfirm('reject'),
          )}
          {btn(
            'approve',
            waives ? 'Approve and waive' : 'Approve as billed',
            () => setConfirm('approve'),
            'cta',
          )}
        </div>
      </section>

      <Modal
        open={confirm !== null && (confirm !== 'approve' || waives)}
        onClose={() => setConfirm(null)}
        title={REASON_TITLE[confirm ?? 'reject']}
        description={
          confirm === 'approve'
            ? 'An open blocking exception is waived by this approval. Say why.'
            : 'Say why, so the next person knows.'
        }
      >
        <div className="space-y-4 p-6">
          <label className="block text-[13px] text-ink-secondary">
            Reason
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              className="mt-1 w-full rounded-[12px] border border-row-border bg-surface p-3 text-[14px] text-ink"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button
              variant="cta"
              disabled={busy || reason.trim() === ''}
              onClick={() => confirm && void act(ACTION_OF[confirm], reason.trim())}
            >
              {REASON_BUTTON[confirm ?? 'reject']}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={confirm === 'approve' && !waives}
        onClose={() => setConfirm(null)}
        title="Approve as billed?"
        description={`${formatInr(target.amountAtRiskPaise)} is at risk across the open exceptions. Approving pays the invoice as printed.`}
      >
        <div className="flex justify-end gap-2 p-6">
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="cta" disabled={busy} onClick={() => void act('approve')}>
            Approve
          </Button>
        </div>
      </Modal>
    </>
  );
}
