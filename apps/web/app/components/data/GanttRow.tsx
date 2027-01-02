import { Check, Clock, Pause, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Skeleton } from '../ui/Skeleton';

export type GanttStage = {
  key: string;
  label: string;
  state: 'done' | 'running' | 'paused' | 'pending';
  ms?: number;
};

const columns = (n: number) => `minmax(0,1.6fr) minmax(0,${n}fr) auto`;

/** Column titles over the trace: INVOICE, one per stage, EVIDENCE. Same grid as `GanttRow`. */
export function GanttHeader({ stages, last }: { stages: string[]; last: string }) {
  return (
    <div
      className="grid items-center gap-3 border-b border-row-border px-6 py-3 font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted"
      style={{ gridTemplateColumns: columns(stages.length) }}
    >
      <span className="pl-12">Invoice</span>
      <span
        className="grid"
        style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0,1fr))` }}
      >
        {stages.map((s) => (
          <span key={s} className="text-center">
            {s}
          </span>
        ))}
      </span>
      <span className="text-right">{last}</span>
    </div>
  );
}

/**
 * A placeholder row of the trace before any document exists: no name, every stage idle (no bar, no
 * tick). It is a shape, not data, so it says nothing about progress.
 */
export function GanttSkeletonRow({ stages }: { stages: number }) {
  return (
    <li
      aria-hidden="true"
      className="grid items-center gap-3 bg-surface px-6 py-3.5"
      style={{ gridTemplateColumns: columns(stages) }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <Skeleton className="size-9 shrink-0 rounded-full motion-reduce:animate-none" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <Skeleton className="h-3 w-40 max-w-full motion-reduce:animate-none" />
          <Skeleton className="h-2.5 w-24 motion-reduce:animate-none" />
        </div>
      </div>
      <div
        className="grid h-5 items-center"
        style={{ gridTemplateColumns: `repeat(${stages}, minmax(0,1fr))` }}
      >
        {Array.from({ length: stages }, (_, i) => `idle-${i}`).map((k, i) => (
          <div
            key={k}
            className={cn(
              'flex h-5 items-center',
              i > 0 && 'border-l border-dashed border-row-border',
            )}
          >
            <span className="h-2 w-full bg-transparent" />
          </div>
        ))}
      </div>
      <span className="w-16" />
    </li>
  );
}

/**
 * One document of the live trace: a status circle, the name, one continuous bar across the stages it
 * has reached with an end cap (done check, paused bar), and a status word per stage for assistive tech.
 */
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
  const allDone = stages.every((s) => s.state === 'done');
  const reached = stages.map((s) => s.state !== 'pending');
  const lastIdx = reached.lastIndexOf(true);
  const firstIdx = reached.indexOf(true);
  const Lead = paused ? TriangleAlert : allDone ? Check : Clock;
  return (
    <li
      className={cn(
        'grid items-center gap-3 px-6 py-3.5',
        paused ? 'bg-pending-row' : 'bg-surface',
      )}
      style={{ gridTemplateColumns: columns(stages.length) }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex size-9 shrink-0 items-center justify-center rounded-full',
            paused
              ? 'border border-variance bg-surface text-variance-ink'
              : allDone
                ? 'bg-proven-wash text-proven-ink'
                : 'bg-muted-pill text-ink-secondary',
          )}
        >
          <Lead className="size-4" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-medium text-ink">{title}</p>
          {sub && <p className="truncate text-[12px] text-ink-muted tabular-nums">{sub}</p>}
        </div>
      </div>
      <div
        className="relative grid h-5 items-center"
        style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0,1fr))` }}
      >
        {stages.map((s, i) => (
          <div
            key={s.key}
            className={cn(
              'relative flex h-5 items-center',
              i > 0 && 'border-l border-dashed border-row-border',
            )}
          >
            <span className="sr-only">{`${s.label}: ${s.state}`}</span>
            <span
              aria-hidden="true"
              className={cn(
                'h-2 w-full',
                i === firstIdx && 'rounded-l-full',
                i === lastIdx && 'rounded-r-full',
                s.state === 'done' && 'bg-proven-block',
                s.state === 'paused' && 'bg-variance-bar',
                s.state === 'running' && 'animate-pulse-dot bg-action-border',
                s.state === 'pending' && 'bg-transparent',
              )}
            />
            {i === lastIdx && (s.state === 'done' || s.state === 'paused') && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute right-0 inline-flex size-4 translate-x-1/2 items-center justify-center rounded-full',
                  s.state === 'done' ? 'bg-proven text-ink-inverse' : 'bg-variance text-ink',
                )}
              >
                {s.state === 'done' ? (
                  <Check className="size-2.5" strokeWidth={3} />
                ) : (
                  <Pause className="size-2.5" strokeWidth={3} />
                )}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="text-right">{action}</div>
    </li>
  );
}
