/** Hatched emerald bars with a percent label above each. Hover snaps to solid. Values are 0..1. */
export function ProvenBarChart({
  bars,
  label,
}: {
  bars: { key: string; label: string; value: number }[];
  label: string;
}) {
  return (
    <figure aria-label={label} className="m-0">
      <ul className="flex h-36 list-none items-end gap-4 border-b border-waffle-held-live p-0">
        {bars.map((b) => (
          <li key={b.key} className="group flex h-full flex-1 flex-col justify-end">
            <span className="mb-1 self-center rounded-full bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-proven-ink shadow-pill tabular-nums">
              {(b.value * 100).toFixed(1)}%
            </span>
            <span
              className="block rounded-t-[6px] border-t-2 border-proven bg-hatch-emerald transition-colors duration-[120ms] group-hover:bg-proven-block"
              style={{ height: `${Math.max(4, b.value * 100)}%` }}
            />
          </li>
        ))}
      </ul>
      <figcaption className="mt-2 flex gap-4 text-[12px] text-ink-muted">
        {bars.map((b) => (
          <span key={b.key} className="flex-1 text-center">
            {b.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
