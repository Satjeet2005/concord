import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

/** A mono `/PO-7731` chip. A button when it has a handler (it jumps to evidence), else plain text. */
export function CitationChip({
  children,
  onClick,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const base =
    'inline-flex items-center rounded-full bg-action-wash px-2.5 py-0.5 font-mono text-[11.5px] font-medium text-action-ink';
  if (!onClick) return <span className={cn(base, className)}>{children}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(base, 'transition-colors duration-[120ms] hover:bg-action-border', className)}
      {...rest}
    >
      {children}
    </button>
  );
}
