import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      {Icon && (
        <span className="mb-1 flex size-12 items-center justify-center rounded-[16px] bg-tray text-ink-muted">
          <Icon aria-hidden="true" className="size-5" strokeWidth={1.5} />
        </span>
      )}
      <h3 className="text-[16px] font-medium text-ink">{title}</h3>
      {children && <p className="max-w-sm text-[13.5px] text-ink-secondary">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
