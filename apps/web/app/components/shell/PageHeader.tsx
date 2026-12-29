import type { ReactNode } from 'react';

/**
 * Top header: 25px title and subtitle on the left, utility pills on the right. With `onSlot` the left
 * half is an empty mount point for a screen's own identity row (see lib/headerSlot).
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  onSlot,
}: {
  title: string;
  subtitle?: ReactNode | undefined;
  actions?: ReactNode;
  onSlot?: ((el: HTMLElement | null) => void) | undefined;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      {onSlot ? (
        <div ref={onSlot} className="min-w-0 flex-1" />
      ) : (
        <div>
          {title && (
            <h1 className="text-[25px] leading-tight font-medium tracking-[-0.025em] text-ink">
              {title}
            </h1>
          )}
          {subtitle && <p className="text-[13.5px] text-ink-muted tabular-nums">{subtitle}</p>}
        </div>
      )}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-3">{actions}</div>}
    </header>
  );
}
