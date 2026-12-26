/** 96 x 5px bar with a vertical gate tick (`gate` is a 0..1 fraction). The value is also printed. */
export function ConfidenceBar({
  value,
  gate,
  label,
}: {
  value: number;
  gate?: number;
  label: string;
}) {
  const pct = Math.max(0, Math.min(1, value));
  const passing = gate === undefined || pct >= gate;
  return (
    <span className="inline-flex items-center gap-2">
      <span
        role="img"
        aria-label={`${label}: ${(pct * 100).toFixed(1)}%`}
        className="relative block h-[5px] w-24 rounded-full bg-track"
      >
        <span
          className={`absolute inset-y-0 left-0 rounded-full ${passing ? 'bg-proven' : 'bg-variance'}`}
          style={{ width: `${pct * 100}%` }}
        />
        {gate !== undefined && (
          <span
            aria-hidden="true"
            className="absolute -top-[3.5px] h-3 w-[1.5px] bg-ink-faint"
            style={{ left: `${gate * 100}%` }}
          />
        )}
      </span>
      <span className="font-mono text-[11.5px] font-medium text-ink-secondary tabular-nums">
        {(pct * 100).toFixed(1)}%
      </span>
    </span>
  );
}
