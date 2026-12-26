import { useReducedMotion } from 'motion/react';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn';

export const HOLD_MS = 600;

/**
 * Press and hold for 600 ms to confirm (pointer, or Space/Enter held). Releasing early cancels.
 * With prefers-reduced-motion the sweep is a static fill and the hold still applies, because the
 * hold is a safety step, not decoration. `onConfirm` fires once per completed hold.
 */
export function HoldToConfirmButton({
  onConfirm,
  children,
  holdMs = HOLD_MS,
  disabled,
  className,
  ...aria
}: {
  onConfirm: () => void;
  children: ReactNode;
  holdMs?: number;
  disabled?: boolean;
  className?: string;
  'aria-keyshortcuts'?: string;
}) {
  const [progress, setProgress] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const raf = useRef<number | null>(null);
  const start = useRef(0);
  const reduce = useReducedMotion();

  function cancel() {
    if (timer.current) clearTimeout(timer.current);
    if (raf.current) cancelAnimationFrame(raf.current);
    timer.current = null;
    raf.current = null;
    setProgress(0);
  }
  function begin() {
    if (disabled || timer.current) return;
    start.current = performance.now();
    timer.current = setTimeout(() => {
      cancel();
      onConfirm();
    }, holdMs);
    const tick = () => {
      setProgress(Math.min(1, (performance.now() - start.current) / holdMs));
      raf.current = requestAnimationFrame(tick);
    };
    if (reduce) setProgress(1);
    else raf.current = requestAnimationFrame(tick);
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (raf.current) cancelAnimationFrame(raf.current);
    },
    [],
  );

  function onKeyDown(e: KeyboardEvent) {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      begin();
    }
  }
  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ' || e.key === 'Enter') cancel();
  }

  return (
    <button
      type="button"
      disabled={disabled}
      aria-describedby={undefined}
      onPointerDown={begin}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={cancel}
      className={cn(
        'relative inline-flex h-[46px] items-center justify-center gap-2 overflow-hidden rounded-full bg-action-cta px-6 text-[14px] font-medium text-ink-inverse shadow-cta select-none disabled:bg-muted-pill disabled:text-ink-secondary disabled:shadow-none',
        className,
      )}
      {...aria}
    >
      <span
        aria-hidden="true"
        data-testid="hold-sweep"
        className="absolute inset-y-0 left-0 bg-ink/25"
        style={{ width: `${progress * 100}%` }}
      />
      <span className="relative inline-flex items-center gap-2">{children}</span>
    </button>
  );
}
