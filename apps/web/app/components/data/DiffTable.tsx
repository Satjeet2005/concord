import { Check, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type DiffRow = { field: string; mine: ReactNode; theirs: ReactNode; same: boolean };

/** Field | this invoice | same? | the other invoice. Differences get a tray tint and a word, not just colour. */
export function DiffTable({
  rows,
  mineLabel,
  theirsLabel,
  caption,
}: {
  rows: DiffRow[];
  mineLabel: string;
  theirsLabel: string;
  caption: string;
}) {
  return (
    <table className="w-full border-collapse text-left text-[13px]">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="font-mono text-[10.5px] uppercase tracking-[0.065em] text-ink-muted">
          <th scope="col" className="px-4 py-2 font-medium">
            Field
          </th>
          <th scope="col" className="px-4 py-2 font-medium">
            {mineLabel}
          </th>
          <th scope="col" className="px-2 py-2 font-medium">
            <span className="sr-only">Same or different</span>
          </th>
          <th scope="col" className="px-4 py-2 font-medium">
            {theirsLabel}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.field}
            className={cn('border-t border-row-border first:border-t-0', !r.same && 'bg-tray')}
          >
            <th scope="row" className="px-4 py-2.5 font-normal text-ink-secondary">
              {r.field}
            </th>
            <td className="px-4 py-2.5 tabular-nums text-ink">{r.mine}</td>
            <td className="px-2 py-2.5">
              {r.same ? (
                <Check aria-label="same" className="size-4 text-check-green" />
              ) : (
                <X aria-label="different" className="size-4 text-variance-ink" />
              )}
            </td>
            <td className="px-4 py-2.5 tabular-nums text-ink">{r.theirs}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
