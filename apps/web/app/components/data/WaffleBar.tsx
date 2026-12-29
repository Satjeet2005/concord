import { cn } from '../../lib/cn';

export type WaffleKind = 'approved' | 'held' | 'issue' | 'pending';

/** The block an invoice status draws: approved, ready (held for a click), issue, or still in progress. */
export const waffleKindOf = (s: string): WaffleKind =>
  s === 'approved'
    ? 'approved'
    : s === 'ready'
      ? 'held'
      : s === 'exception' || s === 'failed'
        ? 'issue'
        : 'pending';

const WRAP_AFTER = 60;

const FILL: Record<WaffleKind, string> = {
  approved: 'bg-proven-block',
  held: 'bg-waffle-held',
  issue: 'bg-variance',
  pending: 'bg-track',
};
const WORD: Record<WaffleKind, string> = {
  approved: 'approved by rules',
  held: 'held',
  issue: 'issue',
  pending: 'pending',
};

/**
 * Wrapping grid of one block per invoice (any batch size, G13). Colour is redundant: the legend and
 * the accessible summary give the counts as words.
 */
export function WaffleBar({ blocks, label }: { blocks: WaffleKind[]; label: string }) {
  const count = (k: WaffleKind) => blocks.filter((b) => b === k).length;
  const summary = (Object.keys(FILL) as WaffleKind[])
    .map((k) => [k, count(k)] as const)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${WORD[k]}`)
    .join(', ');
  return (
    // A batch is at most 50 files, so blocks share one row and stretch to fill it (the prototype's
    // 48 tall blocks); a larger set wraps (G13).
    <div
      role="img"
      aria-label={`${label}: ${summary || 'empty'}`}
      className={cn('flex gap-1', blocks.length > WRAP_AFTER && 'flex-wrap')}
    >
      {blocks
        .map((b, i) => ({ b, id: `block-${i}` }))
        .map(({ b, id }) => (
          <span
            key={id}
            className={cn(
              'h-7 rounded-[4px] transition-colors duration-[320ms] ease-assay',
              blocks.length > WRAP_AFTER ? 'max-w-9 min-w-6 flex-1 basis-6' : 'min-w-0 flex-1',
              FILL[b],
            )}
          />
        ))}
    </div>
  );
}

export function WaffleLegend({
  items,
}: {
  items: { kind: WaffleKind; label: string; count: number; amount?: string }[];
}) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-ink-secondary tabular-nums">
      {items.map((i) => (
        <li key={i.kind} className="inline-flex items-center gap-2">
          <span aria-hidden="true" className={cn('size-2.5 rounded-[3px]', FILL[i.kind])} />
          <span className="font-medium text-ink">{i.count}</span> {i.label}
          {i.amount && <span className="text-ink-muted">{i.amount}</span>}
        </li>
      ))}
    </ul>
  );
}
