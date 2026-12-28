import type { ReactNode } from 'react';

/** Top header: 25px title and subtitle on the left, utility pills on the right. */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode | undefined;
  actions?: ReactNode;
}) {
  return (
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-4">
      <div>
        {title && (
          <h1 className="text-[25px] leading-tight font-medium tracking-[-0.025em] text-ink">
            {title}
          </h1>
        )}
        {subtitle && <p className="text-[13.5px] text-ink-muted tabular-nums">{subtitle}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-3">{actions}</div>}
    </header>
  );
}
