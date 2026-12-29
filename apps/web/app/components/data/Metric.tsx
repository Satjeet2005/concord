import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Eyebrow } from '../ui/Eyebrow';

export function Metric({
  label,
  value,
  hint,
  size = 'kpi',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  size?: 'hero' | 'total' | 'kpi';
}) {
  const text = { hero: 'text-[27px]', total: 'text-[26px]', kpi: 'text-[24px]' }[size];
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <p className={cn('mt-1 font-medium tracking-[-0.025em] tabular-nums text-ink', text)}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[12.5px] text-ink-muted tabular-nums">{hint}</p>}
    </div>
  );
}

export function KpiStrip({
  items,
}: {
  items: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'proven' | 'variance' }[];
}) {
  return (
    <dl className="grid auto-cols-fr grid-flow-col divide-x divide-border">
      {items.map((m) => (
        <div key={m.label} className="px-5 first:pl-0 last:pr-0">
          <dt className="font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted">
            {m.label}
          </dt>
          <dd
            className={cn(
              'mt-1 text-[24px] font-medium tracking-[-0.02em] tabular-nums',
              m.tone === 'proven'
                ? 'text-proven-ink'
                : m.tone === 'variance'
                  ? 'text-variance-ink'
                  : 'text-ink',
            )}
          >
            {m.value}
          </dd>
          {m.hint && <dd className="text-[12.5px] text-ink-muted tabular-nums">{m.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}
