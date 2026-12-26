import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

type Props = HTMLAttributes<HTMLElement> & { as?: 'section' | 'div' | 'article' };

/** Primary ledger card: white, 22px radius, hairline ring, whisper shadow. */
export function Card({ as: Tag = 'section', className, ...rest }: Props) {
  return (
    <Tag
      className={cn('rounded-card bg-surface shadow-card ring-1 ring-ink/5', className)}
      {...rest}
    />
  );
}

/** Inset tray for the PDF viewer and the drop zone. */
export function TrayCard({ as: Tag = 'div', className, ...rest }: Props) {
  return <Tag className={cn('rounded-tray bg-tray', className)} {...rest} />;
}

/** Amber-haloed card for the one decision the person has to make. */
export function DecisionHaloCard({ as: Tag = 'section', className, ...rest }: Props) {
  return (
    <Tag
      className={cn(
        'rounded-card border-[1.5px] border-variance-border bg-surface shadow-decision-halo',
        className,
      )}
      {...rest}
    />
  );
}
