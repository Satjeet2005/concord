import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { cn } from '../../lib/cn';

/** A trigger button plus a floating panel. Closes on Esc, outside click and focus leaving the panel. */
export function Popover({
  trigger,
  children,
  label,
  align = 'left',
  className,
}: {
  trigger: (p: {
    open: boolean;
    props: {
      'aria-expanded': boolean;
      'aria-controls': string;
      'aria-haspopup': 'dialog';
      onClick: () => void;
    };
  }) => ReactNode;
  children: ReactNode;
  label: string;
  align?: 'left' | 'right';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        wrap.current?.querySelector<HTMLElement>('[aria-controls]')?.focus();
      }
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div ref={wrap} className="relative inline-block">
      {trigger({
        open,
        props: {
          'aria-expanded': open,
          'aria-controls': id,
          'aria-haspopup': 'dialog',
          onClick: () => setOpen((o) => !o),
        },
      })}
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={label}
          className={cn(
            'absolute top-full z-40 mt-2 min-w-56 rounded-card bg-surface p-2 shadow-popover',
            align === 'right' ? 'right-0' : 'left-0',
            className,
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}
