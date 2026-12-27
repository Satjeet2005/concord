import { Check, Clock, Hourglass, XCircle } from 'lucide-react';
import { StatusPill } from '../../components/ui/StatusPill';
import { codeLabel, codeTone, STATUS_LABEL } from '../../lib/codes';
import { formatInr } from '../../lib/money';
import type { InvoiceListItem } from '../../lib/types';

const ROLE = { clerk: 'a clerk', manager: 'a manager', cfo: 'the CFO' } as const;

/** G1: what the invoice is waiting for, from contract fields only (status, codes, requiredRole). */
export function WhyItWaits({ item }: { item: InvoiceListItem }) {
  const [first, ...rest] = item.exceptionCodes;
  switch (item.status) {
    case 'exception':
    case 'failed':
      return (
        <span className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-1.5">
            {first ? (
              <StatusPill tone={codeTone(first)}>{codeLabel(first)}</StatusPill>
            ) : (
              <StatusPill tone="blocked" icon={XCircle}>
                {STATUS_LABEL[item.status]}
              </StatusPill>
            )}
            {rest.length > 0 && (
              <span className="text-[12px] text-ink-muted">+{rest.length} more</span>
            )}
          </span>
          <span className="text-[12px] text-ink-muted tabular-nums">
            {item.amountAtRiskPaise > 0 && <>{formatInr(item.amountAtRiskPaise)} at risk</>}
            {item.requiredRole && (
              <>
                {item.amountAtRiskPaise > 0 ? ' · ' : ''}needs {ROLE[item.requiredRole]}
              </>
            )}
          </span>
        </span>
      );
    case 'on_hold':
      return (
        <StatusPill tone="neutral" icon={Hourglass}>
          Waiting for receipt
        </StatusPill>
      );
    case 'ready':
      return (
        <span className="flex flex-col items-start gap-1">
          <StatusPill tone="proven">Ready, one click</StatusPill>
          {item.requiredRole && (
            <span className="text-[12px] text-ink-muted">
              {item.requiredRole === 'clerk'
                ? 'Any reviewer can approve'
                : `needs ${ROLE[item.requiredRole]}`}
            </span>
          )}
        </span>
      );
    case 'approved':
      return (
        <StatusPill tone="proven" icon={Check}>
          {item.autoApproved ? 'Approved by rules' : 'Approved by a person'}
        </StatusPill>
      );
    case 'rejected':
      return (
        <StatusPill tone="neutral" icon={XCircle}>
          Rejected
        </StatusPill>
      );
    default:
      return (
        <StatusPill tone="neutral" icon={Clock}>
          {STATUS_LABEL[item.status]}
        </StatusPill>
      );
  }
}
