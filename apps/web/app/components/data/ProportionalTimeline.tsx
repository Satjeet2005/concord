import type { ReactNode } from 'react';

/** Open horizontal timeline. `at` is a 0..1 position along the axis; labels sit under their dot. */
export function ProportionalTimeline({
  points,
  label,
}: {
  points: {
    key: string;
    at: number;
    title: string;
    sub?: ReactNode;
    tone?: 'proven' | 'variance' | 'neutral';
  }[];
  label: string;
}) {
  const tone = { proven: 'bg-proven', variance: 'bg-variance', neutral: 'bg-ink-faint' } as const;
  return (
    <ol aria-label={label} className="relative h-24 list-none">
      <span aria-hidden="true" className="absolute top-[7px] right-0 left-0 h-px bg-row-border" />
      {points.map((p) => (
        <li
          key={p.key}
          className="absolute top-0 -translate-x-1/2 text-center"
          style={{ left: `${p.at * 100}%` }}
        >
          <span
            aria-hidden="true"
            className={`mx-auto block size-3.5 rounded-full ring-4 ring-surface ${tone[p.tone ?? 'neutral']}`}
          />
          <p className="mt-2 text-[12.5px] font-medium whitespace-nowrap text-ink">{p.title}</p>
          {p.sub && (
            <p className="text-[12px] whitespace-nowrap text-ink-muted tabular-nums">{p.sub}</p>
          )}
        </li>
      ))}
    </ol>
  );
}
