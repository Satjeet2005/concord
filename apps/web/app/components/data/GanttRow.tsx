import { Check, Pause } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type GanttStage = {
  key: string;
  label: string;
  state: 'done' | 'running' | 'paused' | 'pending';
  ms?: number;
};

/** One invoice row of the live trace: a stage cell per step, with a status word for assistive tech. */
export function GanttRow({
  title,
  sub,
  stages,
  action,
}: {
  title: string;
  sub?: ReactNode;
  stages: GanttStage[];
  action?: ReactNode;
}) {
  const paused = stages.some((s) => s.state === 'paused');
  return (
    <li
      className={cn(
        'grid items-center gap-3 px-6 py-3.5',
        paused ? 'bg-pending-row' : 'bg-surface',
      )}
      style={{
        gridTemplateColumns: `minmax(0,1.6fr) repeat(${stages.length}, minmax(0,1fr)) auto`,
      }}
    >
      <div className="min-w-0">
        <p className="truncate text-[13.5px] font-medium text-ink">{title}</p>
        {sub && <p className="truncate text-[12px] text-ink-muted tabular-nums">{sub}</p>}
      </div>
      {stages.map((s) => (
        <div key={s.key} className="relative h-5">
          <span className="sr-only">{`${s.label}: ${s.state}`}</span>
          <span
            aria-hidden="true"
            className={cn(
              'absolute inset-0 flex items-center justify-end rounded-full pr-1',
              s.state === 'done' && 'bg-proven-block text-proven-ink',
              s.state === 'paused' && 'bg-variance-bar text-variance-ink',
              s.state === 'running' && 'animate-pulse-dot bg-action-wash',
              s.state === 'pending' && 'bg-track',
            )}
          >
            {s.state === 'done' && <Check className="size-3.5" strokeWidth={2.25} />}
            {s.state === 'paused' && <Pause className="size-3.5" strokeWidth={2.25} />}
          </span>
        </div>
      ))}
      <div>{action}</div>
    </li>
  );
}
