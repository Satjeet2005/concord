import { cn } from '../../lib/cn';

export type WaffleKind = 'approved' | 'held' | 'issue' | 'pending';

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
    <div role="img" aria-label={`${label}: ${summary || 'empty'}`} className="flex flex-wrap gap-1">
      {blocks
        .map((b, i) => ({ b, id: `block-${i}` }))
        .map(({ b, id }) => (
          <span
            key={id}
            className={cn(
              'h-7 max-w-9 min-w-6 flex-1 basis-6 rounded-[4px] transition-colors duration-[320ms] ease-assay',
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
  items: { kind: WaffleKind; label: string; count: number }[];
}) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-ink-secondary tabular-nums">
      {items.map((i) => (
        <li key={i.kind} className="inline-flex items-center gap-2">
          <span aria-hidden="true" className={cn('size-2.5 rounded-[3px]', FILL[i.kind])} />
          {i.label} <span className="font-medium text-ink">{i.count}</span>
        </li>
      ))}
    </ul>
  );
}
