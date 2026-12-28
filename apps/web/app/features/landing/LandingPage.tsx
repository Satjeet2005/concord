import { ArrowUpRight, Check } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useSampleBatch } from '../drop/useSampleBatch';
import { Brand } from './Brand';
import { Cursor } from './Cursor';
import { Hotspots } from './Hotspots';
import { IndexOverlay } from './IndexOverlay';
import { InfoModal } from './InfoModal';
import { Stage } from './Stage';
import { pct, routesCorrect, stats } from './stats';
import { Trace } from './Trace';
import { usePrefersReducedMotion, useScene } from './useScene';

const delay = (s: number) => ({ '--reveal-delay': `${s}s` }) as CSSProperties;

/** Pulls the element toward the pointer a little while it is near. Off when motion is off. */
function useMagnetic(motion: boolean) {
  const nodes = useRef(new Set<HTMLElement>());
  useEffect(() => {
    if (!motion) return;
    const move = (e: PointerEvent) => {
      for (const el of nodes.current) {
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const near = Math.abs(dx) < r.width && Math.abs(dy) < r.height;
        el.style.transform = near ? `translate(${dx * 0.22}px, ${dy * 0.22}px)` : '';
      }
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      window.removeEventListener('pointermove', move);
      for (const el of nodes.current) el.style.transform = '';
    };
  }, [motion]);
  return (el: HTMLElement | null) => {
    if (el) nodes.current.add(el);
  };
}

export function LandingPage() {
  const reduced = usePrefersReducedMotion();
  // Motion follows prefers-reduced-motion and nothing else.
  const motion = !reduced;
  const scene = useScene(motion);
  const magnet = useMagnetic(motion);
  const [mode, setMode] = useState<'overview' | 'trace'>('overview');
  const [indexOpen, setIndexOpen] = useState(false);
  const [modal, setModal] = useState<'demo' | null>(null);
  const cta = useSampleBatch();
  const hero = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  // Trace mode is a desktop view: below md it is not offered, and a resize out of it leaves it.
  useEffect(() => {
    const m = window.matchMedia?.('(min-width: 768px)');
    if (!m) return;
    const on = () => !m.matches && setMode('overview');
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);

  // Esc leaves trace mode (overlay and modal handle their own Esc first).
  useEffect(() => {
    if (mode !== 'trace' || indexOpen || modal) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMode('overview');
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode, indexOpen, modal]);

  // Headline counter-parallax.
  useEffect(() => {
    const el = title.current;
    if (!motion || !el) return;
    return scene.subscribe((p) => {
      el.style.transform = `translate3d(${p.nx * 6}px, ${p.ny * 4}px, 0)`;
    });
  }, [scene, motion]);

  const trace = mode === 'trace';
  const right = routesCorrect();
  const wrong = stats.invoices - right;

  return (
    <div
      className={`${motion ? 'motion-on' : ''} relative min-h-dvh text-ink md:h-dvh md:overflow-hidden`}
    >
      <Stage scene={scene} motion={motion} />
      <Hotspots visible={!trace} onOpen={() => setModal('demo')} />
      <Trace scene={scene} motion={motion} active={trace} />
      {motion && <Cursor scene={scene} kind={trace ? 'ring' : 'lens'} />}

      <div className="pointer-events-none relative z-20 flex min-h-dvh flex-col justify-between px-6 py-6 sm:px-10 sm:py-8 md:fixed md:inset-0">
        <header className="pointer-events-auto flex items-center justify-between">
          <Brand onClick={() => setMode('overview')} />
          <nav className="flex items-center gap-5 sm:gap-7" aria-label="Landing">
            <button
              type="button"
              onClick={() => setModal('demo')}
              className="hidden cursor-pointer border-0 bg-transparent text-[13.5px] text-ink/80 transition-colors hover:text-ink sm:inline-block"
            >
              Live demo
            </button>
            <button
              ref={magnet}
              type="button"
              aria-label="Open the screen index"
              onClick={() => setIndexOpen(true)}
              className="flex size-[42px] cursor-pointer items-center justify-center gap-1 rounded-full border-0 bg-surface/95 shadow-pill transition-[transform,box-shadow] hover:bg-surface"
            >
              <span className="size-[3.5px] rounded-full bg-ink" />
              <span className="size-[3.5px] rounded-full bg-ink" />
            </button>
          </nav>
        </header>

        <main
          ref={hero}
          className={`flex flex-1 flex-col items-center justify-center px-2 pt-2 pb-[calc(0.5rem+8vh)] text-center transition-opacity duration-500 ${trace ? 'invisible opacity-0' : ''}`}
        >
          <div className="pointer-events-auto max-w-[1100px]">
            <h1
              ref={title}
              className="select-none text-[clamp(3.2rem,min(7.4vw,12vh),6.75rem)] leading-[0.94] tracking-[-0.048em]"
            >
              <span
                className="landing-reveal block font-light whitespace-nowrap text-ink-secondary"
                style={delay(0)}
              >
                Proving every rupee,
              </span>
              <span
                className="landing-reveal block font-medium whitespace-nowrap text-ink"
                style={delay(0.08)}
              >
                <span className="relative inline-block">
                  line by line
                  <span
                    aria-hidden="true"
                    className="ledger-rule bg-hatch-emerald absolute right-0 left-0 -bottom-[0.2em] h-[6px] origin-left rounded-[3px]"
                  />
                  <Check
                    aria-hidden="true"
                    className="ledger-check absolute -right-[22px] -bottom-[calc(0.2em+5px)] size-[14px] text-check-green"
                    strokeWidth={2}
                  />
                </span>
                .
              </span>
            </h1>
            <div className="mx-auto mt-[44px] max-w-[600px]">
              <p
                className="landing-reveal text-[19px] leading-snug font-medium tracking-[-0.01em] text-ink"
                style={delay(0.2)}
              >
                Three-way matching for Indian accounts payable.
              </p>
              <p
                className="landing-reveal mt-2 text-[15px] leading-[1.55] text-ink-body"
                style={delay(0.26)}
              >
                The model reads every PO, goods receipt and GST invoice. Plain code checks GSTIN and
                tax and makes each decision — every value traced back to the PDF.
              </p>
            </div>

            <div
              className="landing-reveal mt-8 flex flex-wrap items-center justify-center gap-3"
              style={delay(0.32)}
            >
              <button
                ref={magnet}
                type="button"
                disabled={cta.sampling}
                onClick={() => void cta.sample()}
                className="inline-flex h-[46px] cursor-pointer items-center gap-2.5 rounded-full border-0 bg-action-cta px-6 text-[13.5px] font-medium tracking-[-0.01em] text-ink-inverse shadow-cta transition-[transform,background] hover:bg-action-cta-hover disabled:opacity-70"
              >
                <span>{cta.sampling ? 'Loading the sample…' : 'Load sample batch'}</span>
                {/* Decoration: Enter works here only because the button has focus. */}
                <span
                  aria-hidden="true"
                  className="inline-flex size-[22px] items-center justify-center rounded-[6px] border border-white/25 bg-white/15 font-mono text-[11px]"
                >
                  ↵
                </span>
              </button>
              <button
                ref={magnet}
                type="button"
                onClick={() => setMode('trace')}
                className="hidden h-[46px] cursor-pointer items-center gap-2 rounded-full border-0 bg-surface/95 px-5 text-[13.5px] font-medium tracking-[-0.01em] text-ink transition-[transform,background] hover:bg-surface md:inline-flex"
              >
                <span>Inspect 3-way trace</span>
                <ArrowUpRight
                  aria-hidden="true"
                  className="size-4 text-ink-muted"
                  strokeWidth={1.7}
                />
              </button>
            </div>
            {cta.limit && (
              <p
                role="alert"
                className="mx-auto mt-3 max-w-[412px] rounded-[14px] bg-variance-wash px-4 py-2.5 text-[13px] text-variance-ink"
              >
                {cta.limit}
              </p>
            )}

            <button
              type="button"
              onClick={() => setModal('demo')}
              title={`Measured on the free tier; ${stats.timing?.source ?? ''}`}
              className="landing-reveal mx-auto mt-7 block w-full max-w-[412px] cursor-pointer rounded-[18px] border-0 bg-surface/92 px-4 py-3 text-left shadow-sticky backdrop-blur-md transition-colors hover:bg-surface"
              style={delay(0.38)}
            >
              <div className="mb-2 flex items-center justify-between gap-3 text-[11.5px]">
                <span className="font-mono text-[10px] tracking-[0.07em] text-ink-muted uppercase">
                  {stats.split} split · Concord's routing
                </span>
                <span className="font-medium text-proven-ink tabular-nums">
                  {right}/{stats.invoices} correct · {pct(stats.metrics.routeAccuracy)}
                </span>
              </div>
              <div
                className="flex h-[14px] items-center gap-[2.5px]"
                role="img"
                aria-label={`Concord's routing on the ${stats.split} split: ${right} of ${stats.invoices} correct`}
              >
                <span className="h-full rounded-[2.5px] bg-proven-block" style={{ flex: right }} />
                {wrong > 0 && (
                  <span className="h-full rounded-[2.5px] bg-variance" style={{ flex: wrong }} />
                )}
              </div>
              <div className="mt-2.5 border-t border-border pt-2 text-[11px]">
                <span className="block text-ink-muted">
                  No sign-up
                  {stats.sample &&
                    ` · sample batch: ${stats.sample.files} files, ${stats.sample.cases} cases`}
                </span>
                {stats.timing && (
                  <span className="mt-0.5 block font-mono text-[11px] tabular-nums text-ink-muted">
                    ~{Math.round(stats.timing.perInvoiceSeconds)} s to read an invoice ·{' '}
                    {stats.sample ? `${stats.sample.cases}-case sample` : 'sample batch'} in{' '}
                    {stats.timing.sampleBatchSeconds} s
                  </span>
                )}
              </div>
            </button>
          </div>
        </main>

        <footer className="pointer-events-auto flex items-center justify-between gap-3">
          {/* Balances the right-hand text so the view toggle stays centred. */}
          <div aria-hidden="true" className="hidden flex-1 md:block" />
          <div className="hidden items-center gap-1 rounded-full bg-surface/90 p-1 shadow-sticky backdrop-blur-md md:flex">
            {(
              [
                ['overview', 'Overview'],
                ['trace', '3-Way Trace'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={mode === k}
                onClick={() => setMode(k)}
                className={`h-8 cursor-pointer rounded-full border-0 px-4 text-[12px] font-medium transition-colors ${mode === k ? 'bg-ink text-ink-inverse' : 'bg-transparent text-ink-secondary hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="ml-auto hidden flex-1 items-center justify-end gap-2 font-mono text-[11px] tracking-[0.06em] text-ink-secondary sm:flex">
            <span>PO · GRN · GST</span>
            <span className="opacity-40">/</span>
            <span>©2026</span>
            <span className="hidden opacity-40 lg:inline">/</span>
            <span className="hidden lg:inline">Inspired by Assay</span>
          </div>
        </footer>
      </div>

      <IndexOverlay open={indexOpen} onClose={() => setIndexOpen(false)} />
      <InfoModal which={modal} onClose={() => setModal(null)} />
    </div>
  );
}
