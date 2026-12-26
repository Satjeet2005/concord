const FILL = {
  proven: 'bg-hatch-emerald',
  variance: 'bg-variance',
  pending: 'bg-track',
  action: 'bg-action',
} as const;

/** Value-weighted segments. `segments[].value` are integers (paise or counts); widths are their share. */
export function SegmentedProgress({
  segments,
  label,
}: {
  segments: { key: string; value: number; tone: keyof typeof FILL; name: string }[];
  label: string;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  return (
    <div
      role="img"
      aria-label={`${label}: ${segments.map((s) => `${s.name} ${s.value}`).join(', ')}`}
      className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full"
    >
      {segments.map((s) => (
        <span
          key={s.key}
          className={FILL[s.tone]}
          style={{ width: `${(s.value / total) * 100}%` }}
        />
      ))}
    </div>
  );
}
