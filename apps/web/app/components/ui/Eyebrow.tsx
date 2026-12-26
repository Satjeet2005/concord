import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        'font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted',
        className,
      )}
    >
      {children}
    </p>
  );
}
