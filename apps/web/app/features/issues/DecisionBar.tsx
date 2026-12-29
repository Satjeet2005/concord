import type { HoldReason } from '@concord/core';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Keycap } from '../../components/ui/Keycap';
import { Modal } from '../../components/ui/Overlay';
import { RadioCard } from '../../components/ui/RadioCard';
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
  /** What the open exception suggests; the matching card carries the "Concord suggests" pill. */
  suggestedAction?: DecisionAction | null;
};

export type DecisionKey = 'approve' | 'reject' | 'hold' | 'credit' | 'release';
const KEY_OF = {
  approve: 'approve',
  reject: 'reject',
  hold: 'hold',
  request_credit_note: 'credit',
  release: 'release',
} as const satisfies Record<DecisionAction, DecisionKey>;

type FlowProps = {
  target: DecisionTarget;
  onDecided: (action: DecisionAction) => void;
  /** The server said the invoice moved on (409) or something else failed: refetch what is shown. */
  onStale?: () => void;
  disabled?: boolean;
};

/**
 * What core allows this role to do with the invoice, the reason dialogs, and the call to the API.
 * Shared by the footer bar (Review) and the consequence cards (Issues).
 */
function useDecisionFlow({ target, onDecided, onStale, disabled }: FlowProps) {
  const { role, reportError } = useSession();
  const { toast } = useToast();
  const { decide } = useDecision();
  const [confirm, setConfirm] = useState<DecisionKey | null>(null);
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
  const message = stale
    ? 'This invoice changed since you opened it.'
    : nothingToDo
      ? `A ${STATUS_LABEL[target.status].toLowerCase()} invoice has no decision left.`
      : (blockedReason ??
        (target.status === 'on_hold'
          ? 'On hold. The only decision left is reject.'
          : `${formatInr(target.amountAtRiskPaise)} at risk`));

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

  const canKey = !busy && !disabled && avail.reject.state === 'allowed';
  const keys = useMemo(
    () => [{ key: 'r', handler: () => canKey && setConfirm('reject') }],
    [canKey],
  );
  useHotkeys(keys);

  const refresh = () => {
    setStale(false);
    onStale?.();
  };

  const modals = (
    <>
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

  return {
    avail,
    waives,
    busy,
    stale,
    message,
    setConfirm,
    refresh,
    modals,
    off: busy || !!disabled || stale,
  };
}

/**
 * The real decision actions (G5) as a footer bar: hold (open to every role: stopping a payment is
 * never blocked), reject with a reason, ask for a credit note when an open exception suggests it,
 * and approve as billed (role-gated). Used on Review. Each shows the amount at risk from the API and
 * computes no new total.
 */
export function DecisionBar({
  target,
  extra,
  onDecided,
  onStale,
  disabled,
}: FlowProps & { extra?: ReactNode }) {
  const flow = useDecisionFlow({
    target,
    onDecided,
    ...(onStale ? { onStale } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
  });
  const { avail, waives } = flow;

  /** One action button from core's verdict: absent, disabled with core's reason, or live. */
  const btn = (action: DecisionAction, label: ReactNode, onClick: () => void, variant?: 'cta') => {
    const a = avail[action];
    if (a.state === 'hidden') return null;
    return (
      <Button
        {...(variant ? { variant } : {})}
        onClick={onClick}
        disabled={flow.off || a.state === 'blocked'}
        {...(a.state === 'blocked' ? { title: a.reason } : {})}
      >
        {label}
      </Button>
    );
  };

  return (
    <>
      <section
        aria-label="Decision"
        className="fixed right-7 bottom-6 left-[calc(82px+1.75rem)] z-30 flex items-center justify-between gap-4 rounded-card bg-surface px-6 py-4 shadow-sticky"
      >
        <p className="text-[13px] text-ink-secondary" role={flow.stale ? 'alert' : undefined}>
          {flow.message}
        </p>
        <div className="flex items-center gap-2">
          {flow.stale && <Button onClick={flow.refresh}>Refresh</Button>}
          {extra}
          {btn('release', 'Release hold', () => flow.setConfirm('release'))}
          {btn('hold', 'Hold', () => flow.setConfirm('hold'))}
          {btn('request_credit_note', 'Ask for credit note', () => flow.setConfirm('credit'))}
          {btn(
            'reject',
            <>
              Reject <Keycap>R</Keycap>
            </>,
            () => flow.setConfirm('reject'),
          )}
          {btn(
            'approve',
            waives ? 'Approve and waive' : 'Approve as billed',
            () => flow.setConfirm('approve'),
            'cta',
          )}
        </div>
      </section>
      {flow.modals}
    </>
  );
}

/** Order the cards are offered in: the recovering action first, the stopping ones last. */
const CARD_ORDER: DecisionAction[] = [
  'request_credit_note',
  'approve',
  'reject',
  'hold',
  'release',
];

/**
 * The same actions as consequence cards (G5, prototype's Issues screen): one card per action core
 * offers this role, a disabled card with core's reason where a higher role could act. Pick a card,
 * then Confirm; the reason dialog opens where core needs a reason. A "Concord suggests" pill appears
 * only on the card the open exception's `suggestedAction` names. Skip [S] and R stay in a slim footer.
 */
export function DecisionCards({
  target,
  extra,
  onDecided,
  onStale,
  disabled,
}: FlowProps & { extra?: ReactNode }) {
  const flow = useDecisionFlow({
    target,
    onDecided,
    ...(onStale ? { onStale } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
  });
  const { avail, waives } = flow;
  const [picked, setPicked] = useState<DecisionAction | ''>('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new invoice starts with nothing picked
  useEffect(() => setPicked(''), [target.id]);
  const shown = CARD_ORDER.filter((a) => avail[a].state !== 'hidden');
  const pickedOk = picked !== '' && avail[picked].state === 'allowed';
  const total = target.totalPaise === null ? null : formatInr(target.totalPaise);
  const atRisk = formatInr(target.amountAtRiskPaise);
  const openBlocks = target.exceptions.filter((e) => e.status === 'open' && e.severity === 'block');

  const text: Record<DecisionAction, { title: string; line: string }> = {
    request_credit_note: {
      title: 'Request credit note',
      line:
        target.amountAtRiskPaise > 0 ? `Recovers ${atRisk}` : 'Asks the vendor for a credit note',
    },
    approve: {
      title: waives ? 'Approve and waive' : 'Approve as billed',
      line: `${total ? `Pays ${total} as billed` : 'Pays the invoice as printed'}${
        waives
          ? `; waives ${openBlocks.length} blocking exception${openBlocks.length === 1 ? '' : 's'}`
          : ''
      }`,
    },
    reject: {
      title: 'Reject',
      line:
        target.amountAtRiskPaise > 0 ? `Pays nothing; removes ${atRisk} at risk` : 'Pays nothing',
    },
    hold: {
      title: 'Hold',
      line: total
        ? `Nothing is paid until released; ${total} waits`
        : 'Nothing is paid until released',
    },
    release: { title: 'Release hold', line: 'Back to the queue, routed again' },
  };

  const confirmPicked = () => {
    if (pickedOk) flow.setConfirm(KEY_OF[picked]);
  };

  return (
    <>
      <fieldset className="m-0 min-w-0 border-0 p-0" disabled={flow.off}>
        <legend className="sr-only">Decision for this invoice</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {shown.map((a) => {
            const state = avail[a];
            return (
              <RadioCard
                key={a}
                name="decision"
                value={a}
                checked={picked === a}
                onChange={() => setPicked(a)}
                disabled={state.state === 'blocked'}
                suggested={target.suggestedAction === a}
                title={
                  <>
                    {text[a].title}
                    {a === 'reject' && state.state === 'allowed' && (
                      <span className="ml-2 align-middle">
                        <Keycap tone="wash">R</Keycap>
                      </span>
                    )}
                  </>
                }
              >
                {state.state === 'blocked' ? state.reason : text[a].line}
              </RadioCard>
            );
          })}
        </div>
      </fieldset>
      <section
        aria-label="Decision"
        className="fixed right-7 bottom-6 left-[calc(82px+1.75rem)] z-30 flex items-center justify-between gap-4 rounded-card bg-surface px-6 py-3 shadow-sticky"
      >
        <p className="text-[13px] text-ink-secondary" role={flow.stale ? 'alert' : undefined}>
          {flow.message}
        </p>
        <div className="flex items-center gap-2">
          {flow.stale && <Button onClick={flow.refresh}>Refresh</Button>}
          {extra}
          <Button variant="cta" size="lg" disabled={flow.off || !pickedOk} onClick={confirmPicked}>
            Confirm
          </Button>
        </div>
      </section>
      {flow.modals}
    </>
  );
}
