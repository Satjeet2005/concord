import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { type KeyboardEvent, type ReactNode, useMemo, useRef } from 'react';
import { cn } from '../../lib/cn';

export type Column<T extends object> = {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'right';
  headerLabel?: string;
  /** CSS width. When any column has one the table uses a fixed layout so stacked tables line up. */
  width?: string;
};

const features = tableFeatures({});

/**
 * TanStack-driven ledger table. Rows are not clickable: put a link or button (`data-row-action`) in a
 * cell, and J/K or the arrow keys rove focus between those actions. Caller owns the semantics of the
 * action; the table only moves focus. Column headers can carry a mono eyebrow style.
 */
export function DataTable<T extends object>({
  columns,
  data,
  getRowId,
  caption,
  selectedId,
  hideHeader,
}: {
  columns: Column<T>[];
  data: T[];
  getRowId: (row: T) => string;
  caption: string;
  selectedId?: string | null | undefined;
  /** Hide the column header row visually (a second table under one shared header). Keeps it for screen readers. */
  hideHeader?: boolean;
}) {
  const helper = useMemo(() => createColumnHelper<typeof features, T>(), []);
  const defs = useMemo(
    () =>
      helper.columns(
        columns.map((c) =>
          helper.display({
            id: c.id,
            header: () => c.header,
            cell: ({ row }) => c.cell(row.original),
          }),
        ),
      ),
    [helper, columns],
  );
  const table = useTable({ features, columns: defs, data, getRowId });
  const body = useRef<HTMLTableSectionElement>(null);
  const align = (id: string) =>
    columns.find((c) => c.id === id)?.align === 'right' ? 'text-right' : 'text-left';

  function onKeyDown(e: KeyboardEvent<HTMLTableSectionElement>) {
    const down = e.key === 'j' || e.key === 'ArrowDown';
    const up = e.key === 'k' || e.key === 'ArrowUp';
    if (!down && !up) return;
    const actions = [...(body.current?.querySelectorAll<HTMLElement>('[data-row-action]') ?? [])];
    const i = actions.indexOf(document.activeElement as HTMLElement);
    if (i === -1) return;
    e.preventDefault();
    actions[Math.max(0, Math.min(actions.length - 1, i + (down ? 1 : -1)))]?.focus();
  }

  return (
    <table
      className={cn(
        'w-full border-collapse text-[13.5px]',
        columns.some((c) => c.width) && 'table-fixed',
      )}
    >
      {columns.some((c) => c.width) && (
        <colgroup>
          {columns.map((c) => (
            <col key={c.id} {...(c.width ? { style: { width: c.width } } : {})} />
          ))}
        </colgroup>
      )}
      <caption className="sr-only">{caption}</caption>
      <thead className={cn('bg-surface', hideHeader && 'sr-only')}>
        {table.getHeaderGroups().map((g) => (
          <tr key={g.id} className="border-b border-border">
            {g.headers.map((h) => (
              <th
                key={h.id}
                scope="col"
                className={cn(
                  'px-4 py-3 font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted',
                  align(h.column.id),
                )}
              >
                {h.isPlaceholder ? null : <table.FlexRender header={h} />}
              </th>
            ))}
          </tr>
        ))}
      </thead>
      <tbody ref={body} onKeyDown={onKeyDown}>
        {table.getRowModel().rows.map((row) => (
          <tr
            key={row.id}
            aria-current={selectedId === row.id ? 'true' : undefined}
            className={cn(
              'border-t border-row-border first:border-t-0 hover:bg-surface-subtle',
              selectedId === row.id && 'bg-surface-selected',
            )}
          >
            {row.getAllCells().map((cell) => (
              <td key={cell.id} className={cn('px-4 py-3 tabular-nums', align(cell.column.id))}>
                <table.FlexRender cell={cell} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
