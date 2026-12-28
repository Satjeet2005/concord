import { cn } from '../../lib/cn';

export type MatchState = 'matched' | 'variance' | 'missing';
const TONE: Record<MatchState, string> = {
  matched: 'bg-proven',
  variance: 'bg-variance',
  missing: 'bg-track ring-1 ring-ink-faint ring-inset',
};
const WORD: Record<MatchState, string> = {
  matched: 'matched',
  variance: 'variance',
  missing: 'missing',
};

/** INV / PO / RCV three-way dots. Each dot is named, so it never relies on colour. */
export function MatchDots({ inv, po, rcv }: { inv: MatchState; po: MatchState; rcv: MatchState }) {
  const dots = [
    ['Invoice', inv],
    ['PO', po],
    ['Receipt', rcv],
  ] as const;
  return (
    <span
      className="inline-flex items-center gap-1.5"
      role="img"
      aria-label={dots.map(([n, s]) => `${n} ${WORD[s]}`).join(', ')}
    >
      {dots.map(([n, s]) => (
        <span key={n} className={cn('size-2.5 rounded-full', TONE[s])} />
      ))}
    </span>
  );
}
