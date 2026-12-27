import { ROLE_ORDER } from '@concord/contracts';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Keycap } from '../../components/ui/Keycap';
import { Modal } from '../../components/ui/Overlay';
import { useToast } from '../../components/ui/Toast';
import { useDecision } from '../../data/hooks';
import { STATUS_LABEL } from '../../lib/codes';
import { ApiError } from '../../lib/http';
import { useHotkeys } from '../../lib/keyboard';
import { formatInr } from '../../lib/money';
import { useSession } from '../../lib/session';
import type { DecisionAction, InvoiceStatus, Role } from '../../lib/types';

const ROLE_WORDS = { clerk: 'a clerk', manager: 'a manager', cfo: 'the CFO' } as const;
const DONE = {
  approve: 'approved',
  hold: 'put on hold',
  reject: 'rejected',
  request_credit_note: 'sent back for a credit note',
} as const;

const ACTION_OF = {
  approve: 'approve',
  reject: 'reject',
  hold: 'hold',
  credit: 'request_credit_note',
} as const;
const REASON_TITLE = {
  approve: 'Approve and waive the block?',
  reject: 'Reject this invoice?',
  hold: 'Hold this invoice?',
  credit: 'Ask for a credit note?',
} as const;
const REASON_BUTTON = {
  approve: 'Approve',
  reject: 'Reject',
  hold: 'Hold',
  credit: 'Ask for credit note',
} as const;

export type DecisionTarget = {
  id: string;
  status: InvoiceStatus;
  requiredRole: Role | null;
  amountAtRiskPaise: number;
  label: string;
};

/**
 * The real decision actions (G5): hold (open to every role: stopping a payment is never blocked), reject with a reason, ask for a credit note when an open
 * exception suggests it, and approve as billed (role-gated). Shared by Issues and Review. Each shows
 * the amount at risk from the API and computes no new total.
 */
export function DecisionBar({
  target,
  wantsCredit,
  waives = false,
  extra,
  onDecided,
  onStale,
  disabled,
}: {
  target: DecisionTarget;
  wantsCredit: boolean;
  /** Approving would pass an open blocking exception: that is a waiver and needs a reason. */
  waives?: boolean;
  extra?: ReactNode;
  onDecided: (action: DecisionAction) => void;
  /** The server said the invoice moved on (409) or something else failed: refetch what is shown. */
  onStale?: () => void;
  disabled?: boolean;
}) {
  const { role, reportError } = useSession();
  const { toast } = useToast();
  const { decide } = useDecision();
  const [confirm, setConfirm] = useState<'approve' | 'reject' | 'hold' | 'credit' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const openedAt = useRef(Date.now());
  // biome-ignore lint/correctness/useExhaustiveDependencies: the id is the trigger
  useEffect(() => {
    openedAt.current = Date.now();
    setStale(false);
  }, [target.id]);

  // The PRD's decision rules, so the bar offers only what the API accepts from this status.
  const offers = {
    approve: target.status === 'ready' || target.status === 'exception',
    hold: target.status === 'ready' || target.status === 'exception',
    reject: ['ready', 'exception', 'on_hold'].includes(target.status),
    credit: target.status === 'exception' && wantsCredit,
  };
  const nothingToDo = !offers.approve && !offers.hold && !offers.reject;

  const allowed =
    target.requiredRole !== null &&
    ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(target.requiredRole);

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

  const canKey = !busy && !disabled && offers.reject;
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
              : target.status === 'on_hold'
                ? 'On hold. The only decision left is reject.'
                : allowed
                  ? `${formatInr(target.amountAtRiskPaise)} at risk`
                  : `Approving needs ${target.requiredRole ? ROLE_WORDS[target.requiredRole] : 'a higher role'}`}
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
          {offers.hold && (
            <Button onClick={() => setConfirm('hold')} disabled={busy || disabled || stale}>
              Hold
            </Button>
          )}
          {offers.credit && (
            <Button
              onClick={() => setConfirm('credit')}
              disabled={busy || disabled || stale || !allowed}
            >
              Ask for credit note
            </Button>
          )}
          {offers.reject && (
            <Button
              onClick={() => setConfirm('reject')}
              disabled={busy || disabled || stale || !allowed}
            >
              Reject <Keycap>R</Keycap>
            </Button>
          )}
          {offers.approve && (
            <Button
              variant="cta"
              disabled={busy || disabled || stale || !allowed}
              onClick={() => setConfirm('approve')}
              title={
                allowed || !target.requiredRole
                  ? undefined
                  : `Needs ${ROLE_WORDS[target.requiredRole]}`
              }
            >
              Approve as billed
            </Button>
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
