import { AlertTriangle, Check } from 'lucide-react';
import type { ReactNode } from 'react';

export type CheckItem = { key: string; label: string; detail?: ReactNode; ok: boolean };

export function ChecksList({ items }: { items: CheckItem[] }) {
  return (
    <ul className="list-none divide-y divide-dashed divide-check-divider p-0">
      {items.map((c) => (
        <li key={c.key} className="flex items-start gap-3 py-2.5 text-[13px]">
          {c.ok ? (
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-check-green" />
          ) : (
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-variance" />
          )}
          <span className="flex-1 text-ink">
            {c.label}
            <span className="sr-only">{c.ok ? ': passed' : ': needs a decision'}</span>
          </span>
          {c.detail && <span className="text-ink-secondary tabular-nums">{c.detail}</span>}
        </li>
      ))}
    </ul>
  );
}
