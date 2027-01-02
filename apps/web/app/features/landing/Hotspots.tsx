import { pct, splitLabel, stats } from './stats';

type Spot = {
  key: 'demo' | 'arch' | 'evals';
  label: string;
  pos: string;
  dot: string;
  callout: string;
  strip: string;
  pillCls: string;
  pill: string;
  eyebrow: string;
  headline: string;
  right: boolean;
};

/**
 * Three dots over the outer objects of the backdrop. Each is a hover and focus callout and nothing
 * more: clicking does nothing (no dialog, no navigation, no request). Callouts open vertically, away
 * from the headline.
 */
export function Hotspots({ visible }: { visible: boolean }) {
  const spots: Spot[] = [
    {
      key: 'demo',
      label: '3-way match',
      pos: 'left-[16%] top-[54%]',
      dot: 'bg-proven',
      callout: 'bottom-12 left-0',
      strip: 'bg-hatch-emerald',
      pillCls: 'bg-proven-wash text-proven-ink',
      pill: stats.sample ? `${stats.sample.files} sample PDFs` : 'Sample batch',
      eyebrow: 'INV · PO · RCV',
      headline: 'Deterministic 3-way match',
      right: false,
    },
    {
      key: 'arch',
      label: 'How a rupee is checked',
      pos: 'left-[84%] top-[36%]',
      dot: 'bg-variance',
      callout: 'top-12 right-0',
      strip: 'bg-hatch-amber',
      pillCls: 'bg-variance-wash text-variance-ink',
      pill: 'GSTIN mod-36',
      eyebrow: 'MONEY',
      headline: 'Integer paise, never a float',
      right: true,
    },
    {
      key: 'evals',
      label: 'Eval gate',
      pos: 'left-[82%] top-[72%]',
      dot: 'bg-action',
      callout: 'bottom-12 right-0',
      strip: 'bg-hatch-emerald',
      pillCls: 'bg-action-wash text-action-ink',
      pill: stats.gatesPassed ? 'Gates pass' : 'Gate failing',
      eyebrow: stats.codes ? `${stats.codes} CODES` : 'EVAL',
      headline: `${stats.falseApprovals} false approvals · ${pct(stats.metrics.exceptionRecall)} recall (${splitLabel()})`,
      right: true,
    },
  ];
  return (
    <aside
      aria-label="Highlights"
      className={`pointer-events-none fixed inset-0 z-[30] transition-opacity duration-500 ${visible ? 'opacity-100' : 'opacity-0'}`}
    >
      {spots.map((s) => (
        <div
          key={s.key}
          className={`group pointer-events-auto absolute hidden -translate-x-1/2 -translate-y-1/2 md:block ${s.pos} ${visible ? '' : 'pointer-events-none'}`}
        >
          {/* A focus stop so the callout opens from the keyboard too; it has no action. */}
          {/* biome-ignore lint/a11y/useSemanticElements: a labelled focus stop that describes itself by its callout; a fieldset would announce a form group */}
          <div
            role="group"
            tabIndex={visible ? 0 : -1}
            aria-label={s.label}
            aria-describedby={`hotspot-${s.key}`}
            className="flex size-9 items-center justify-center rounded-full"
          >
            <span
              className={`size-2.5 rounded-full ring-4 ring-white/90 transition-transform group-hover:scale-125 group-focus-within:scale-125 ${s.dot}`}
            />
          </div>
          <div
            id={`hotspot-${s.key}`}
            className={`pointer-events-none absolute whitespace-nowrap rounded-[16px] bg-surface opacity-0 shadow-popover transition-all duration-200 group-focus-within:opacity-100 group-hover:opacity-100 ${s.callout}`}
          >
            <div className={`h-1.5 rounded-t-[16px] border-b border-card-border ${s.strip}`} />
            <div className={`px-3.5 py-2.5 ${s.right ? 'text-right' : ''}`}>
              <div
                className={`flex items-center gap-2 ${s.right ? 'justify-end' : 'justify-between'}`}
              >
                <span className="font-mono text-[9.5px] uppercase tracking-[0.07em] text-ink-muted">
                  {s.eyebrow}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${s.pillCls}`}>
                  {s.pill}
                </span>
              </div>
              <div className="mt-1 text-[13px] font-medium tabular-nums text-ink">{s.headline}</div>
            </div>
          </div>
        </div>
      ))}
    </aside>
  );
}
