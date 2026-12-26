import { type KeyboardEvent, type ReactNode, useId, useRef } from 'react';
import { cn } from '../../lib/cn';

export type Segment<T extends string> = { value: T; label: ReactNode; count?: number };

/** Radio group styled as a floating pill. Arrow keys move and select; Home/End jump. */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  segments,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  segments: Segment<T>[];
  label: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();

  function onKey(e: KeyboardEvent, i: number) {
    const last = segments.length - 1;
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? i === last
          ? 0
          : i + 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? i === 0
            ? last
            : i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    const seg = segments[next];
    if (seg) onChange(seg.value);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex gap-1 rounded-full bg-surface p-1 shadow-pill"
    >
      {segments.map((s, i) => {
        const active = s.value === value;
        return (
          // biome-ignore lint/a11y/useSemanticElements: roving-tabindex radio group on buttons (ARIA authoring guide)
          <button
            key={s.value}
            id={`${id}-${s.value}`}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(s.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              'h-9 rounded-full px-4 text-[13.5px] font-medium tabular-nums transition-colors duration-[120ms]',
              active ? 'bg-ink text-ink-inverse' : 'text-ink-secondary hover:bg-surface-subtle',
            )}
          >
            {s.label}
            {s.count !== undefined && <span className="ml-1.5 tabular-nums">{s.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
