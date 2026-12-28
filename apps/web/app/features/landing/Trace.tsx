import { useEffect, useRef, useState } from 'react';
import { formatInr, formatQty } from '../../lib/money';
import type { LandingTrace } from './stats';
import type { Scene } from './useScene';

/** The three documents of one real price-variance case; see landing-trace.json (loaded as its own chunk). */
export function Trace({
  scene,
  motion,
  active,
  onBack,
}: {
  scene: Scene;
  motion: boolean;
  active: boolean;
  onBack: () => void;
}) {
  const [t, setT] = useState<LandingTrace | null>(null);
  useEffect(() => {
    let live = true;
    import('./landing-trace.json').then((m) => live && setT(m.default as LandingTrace));
    return () => {
      live = false;
    };
  }, []);
  const po = useRef<HTMLDivElement>(null);
  const grn = useRef<HTMLDivElement>(null);
  const inv = useRef<HTMLDivElement>(null);
  const beam = useRef<HTMLDivElement>(null);
  const [aligned, setAligned] = useState(false);

  useEffect(() => {
    if (!active || !motion) return;
    let last = false;
    const off = scene.subscribe((p) => {
      const { nx, ny } = p;
      if (po.current)
        po.current.style.transform = `translate3d(${-nx * 24}px, ${-ny * 16}px, 0) rotateY(${-nx * 5}deg)`;
      if (grn.current)
        grn.current.style.transform = `translate3d(calc(-50% + ${nx * 14}px), ${ny * 12}px, 0)`;
      if (inv.current)
        inv.current.style.transform = `translate3d(${-nx * 28}px, ${ny * 18}px, 0) rotateY(${-nx * 6}deg)`;
      const near = Math.hypot(nx, ny) < 0.32;
      if (near !== last) {
        last = near;
        setAligned(near);
      }
    });
    return () => {
      off();
      for (const r of [po, grn, inv]) if (r.current) r.current.style.transform = '';
      setAligned(false);
    };
  }, [scene, motion, active]);

  if (!t) return null;
  // Without motion there is no pointer to align with: show the aligned state, which is the finding.
  const lock = motion ? aligned : true;
  return (
    <div
      aria-hidden={!active}
      className={`pointer-events-none fixed inset-0 z-[18] flex flex-col items-center justify-center px-6 transition-opacity duration-500 ${active ? 'opacity-100' : 'invisible opacity-0'}`}
    >
      <div className="relative mb-6 inline-flex items-center gap-2 rounded-full border border-card-border bg-surface/95 px-3.5 py-1.5 shadow-pill">
        {active && (
          <button
            type="button"
            onClick={onBack}
            className="pointer-events-auto absolute top-1/2 right-full mr-4 -translate-y-1/2 cursor-pointer border-0 bg-transparent text-[13.5px] whitespace-nowrap text-ink-body transition-colors hover:text-ink"
          >
            ← Back
          </button>
        )}
        <span className="size-2 rounded-full bg-proven" />
        <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-ink-secondary">
          3-way evidence trace{motion ? ' · move the cursor to the centre to align' : ''}
        </span>
      </div>
      <div className="relative flex h-[340px] w-full max-w-[960px] items-center justify-center">
        <div
          ref={beam}
          className={`absolute top-1/2 right-12 left-12 h-[2px] -translate-y-1/2 bg-gradient-to-r from-transparent via-proven to-transparent transition-opacity duration-300 ${lock ? 'opacity-85' : 'opacity-0'}`}
        />
        <Card
          r={po}
          cls="absolute top-[12%] left-[6%] w-[270px]"
          aligned={lock}
          hatch="emerald"
          kind="Purchase order"
          pill={`Ordered ${formatQty(t.po.qtyMilli, t.po.uom)}`}
          pillTone="proven"
          id={t.po.number}
          sub={t.supplier}
          left={`Line ${t.po.lineNo} · ${formatQty(t.po.qtyMilli, t.po.uom)}`}
          right={`${formatInr(t.po.unitPricePaise)} each`}
        />
        <Card
          r={grn}
          cls="absolute bottom-[8%] left-1/2 z-[2] w-[275px] -translate-x-1/2"
          aligned={lock}
          hatch="emerald"
          kind="Goods receipt"
          pill="Received"
          pillTone="proven"
          id={t.grn.number}
          sub="Matched to the same PO line"
          left="Received qty"
          right={`${formatQty(t.grn.receivedMilli)} of ${formatQty(t.grn.orderedMilli)} ✓`}
          rightTone="proven"
        />
        <Card
          r={inv}
          cls="absolute top-[14%] right-[6%] w-[270px]"
          aligned={lock}
          hatch="amber"
          kind="Tax invoice"
          pill={`+${t.variancePct}% price`}
          pillTone="variance"
          id={t.invoice.number}
          sub={`GSTIN ${t.gstin}`}
          subMono
          left={`Line ${t.po.lineNo} · ${formatQty(t.invoice.qtyMilli, t.po.uom)}`}
          leftTone="variance"
          right={`${formatInr(t.invoice.unitPricePaise)} each`}
        />
      </div>
      <div className="mt-4 flex h-[38px] items-center justify-center">
        <div
          className={`rounded-full bg-surface px-4 py-2 text-[12.5px] font-medium text-proven-ink shadow-pill transition-opacity duration-300 ${lock ? 'opacity-100' : 'opacity-0'}`}
        >
          ✓ 3-way match locked · Line {t.po.lineNo} paused for review (price +{t.variancePct}% over
          the PO)
        </div>
      </div>
    </div>
  );
}

function Card(p: {
  r: React.RefObject<HTMLDivElement | null>;
  cls: string;
  aligned: boolean;
  hatch: 'emerald' | 'amber';
  kind: string;
  pill: string;
  pillTone: 'proven' | 'variance';
  id: string;
  sub: string;
  subMono?: boolean;
  left: string;
  leftTone?: 'variance';
  right: string;
  rightTone?: 'proven';
}) {
  return (
    <div
      ref={p.r}
      data-aligned={p.aligned}
      className={`landing-pane overflow-hidden rounded-[20px] ${p.cls}`}
    >
      <div
        className={`h-1.5 border-b border-card-border ${p.hatch === 'emerald' ? 'bg-hatch-emerald' : 'bg-hatch-amber'}`}
      />
      <div className="p-4">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`font-mono text-[10px] uppercase tracking-[0.08em] ${p.pillTone === 'variance' ? 'text-variance-ink' : 'text-ink-muted'}`}
          >
            {p.kind}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${p.pillTone === 'proven' ? 'bg-proven-wash text-proven-ink' : 'bg-variance-wash text-variance-ink'}`}
          >
            {p.pill}
          </span>
        </div>
        <div className="mt-2 font-mono text-[15px] font-semibold text-ink">{p.id}</div>
        <div
          className={`mt-0.5 text-ink-secondary ${p.subMono ? 'font-mono text-[11.5px]' : 'text-[12.5px]'}`}
        >
          {p.sub}
        </div>
        <div className="mt-3.5 flex items-baseline justify-between border-t border-border pt-2.5 text-[12.5px] tabular-nums">
          <span
            className={
              p.leftTone === 'variance' ? 'font-medium text-variance-ink' : 'text-ink-muted'
            }
          >
            {p.left}
          </span>
          <span
            className={`font-semibold ${p.rightTone === 'proven' ? 'text-proven-ink' : 'text-ink'}`}
          >
            {p.right}
          </span>
        </div>
      </div>
    </div>
  );
}
