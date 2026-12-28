import { cn } from '../../lib/cn';

/** A 22px keycap. `aria-hidden`: the button around it carries `aria-keyshortcuts`. */
export function Keycap({
  children,
  tone = 'inherit',
  className,
}: {
  children: string;
  tone?: 'inherit' | 'wash' | 'white';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-[22px] items-center justify-center rounded-[6px] border border-current/25 font-mono text-[11px] font-medium',
        tone === 'white' && 'border-card-border bg-surface text-ink-secondary',
        tone === 'wash' && 'border-transparent bg-footer-wash text-ink-secondary',
        className,
      )}
    >
      {children}
    </span>
  );
}
