import { Check } from 'lucide-react';

/** Tilted rubber stamp, e.g. "PROVEN 6/7". Purely informational; the numbers are the content. */
export function ProvenStamp({ proven, total }: { proven: number; total: number }) {
  return (
    <span className="inline-flex -rotate-[5deg] items-center gap-1.5 rounded-[8px] border-2 border-proven bg-proven-wash/70 px-3 py-1 font-mono text-[12px] font-semibold tracking-[0.06em] text-proven-ink uppercase">
      <Check aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
      Proven {proven}/{total}
    </span>
  );
}
