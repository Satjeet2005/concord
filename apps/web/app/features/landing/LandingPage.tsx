import { Check } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { SampleIcon } from '../drop/SampleIcon';
import { useSampleBatch } from '../drop/useSampleBatch';
import { Brand } from './Brand';
import { Cursor } from './Cursor';
import { Hotspots } from './Hotspots';
import { IndexOverlay } from './IndexOverlay';
import { InfoModal } from './InfoModal';
import { Stage } from './Stage';
import { stats } from './stats';
import { Trace } from './Trace';
import { useCoarsePointer, usePrefersReducedMotion, useScene } from './useScene';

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
  const coarse = useCoarsePointer();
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

  return (
    <div
      className={`${motion ? 'motion-on' : ''} relative min-h-dvh text-ink md:h-dvh md:overflow-hidden`}
    >
      <Stage scene={scene} motion={motion} />
      <Hotspots visible={!trace} onOpen={() => setModal('demo')} />
      <Trace scene={scene} motion={motion} active={trace} onBack={() => setMode('overview')} />
      {motion && !coarse && <Cursor scene={scene} kind={trace ? 'ring' : 'lens'} />}

      <div className="pointer-events-none relative z-20 flex min-h-dvh flex-col justify-between px-6 py-6 sm:px-10 sm:py-8 md:fixed md:inset-0">
        <header className="pointer-events-auto flex items-center justify-between">
          <Brand onClick={() => setMode('overview')} />
          <nav className="flex items-center gap-5 sm:gap-7" aria-label="Landing">
            <button
              type="button"
              data-cursor="Preview"
              aria-label="Live demo preview"
              onClick={() => setModal('demo')}
              className="hidden cursor-pointer border-0 bg-transparent text-[13.5px] text-ink/80 transition-colors hover:text-ink sm:inline-block"
            >
              Live demo
            </button>
            <button
              type="button"
              data-cursor="3-Way"
              aria-label="How matching works, 3-way trace"
              onClick={() => setMode('trace')}
              className="hidden cursor-pointer border-0 bg-transparent text-[13.5px] text-ink-body transition-colors hover:text-ink md:inline-block"
            >
              How matching works
            </button>
            <button
              ref={magnet}
              type="button"
              data-cursor="Index"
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
                tax and makes each decision, with every value traced back to the PDF.
              </p>
            </div>

            <div className="landing-reveal mt-8 flex justify-center" style={delay(0.32)}>
              <button
                type="button"
                disabled={cta.sampling}
                aria-busy={cta.sampling}
                onClick={() => void cta.sample()}
                className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-[12px] border-0 bg-ink px-6 text-[15px] font-medium text-ink-inverse transition-colors hover:bg-ink-raised hover:shadow-ink-button focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action-cta active:translate-y-px disabled:cursor-wait disabled:hover:bg-ink disabled:hover:shadow-none disabled:active:translate-y-0"
              >
                <SampleIcon sampling={cta.sampling} />
                <span>{cta.sampling ? 'Starting…' : 'Run the sample batch'}</span>
              </button>
            </div>
            {cta.limit && (
              <p role="alert" className="mx-auto mt-3 max-w-[412px] text-[13.5px] text-ink-body">
                {cta.limit}
              </p>
            )}

            {stats.sample && stats.timing && stats.timing.replayP50Seconds < 60 && (
              <p
                className="landing-reveal mt-7 font-mono text-[11px] text-ink-muted tabular-nums"
                style={delay(0.38)}
                title={`Measured on the free tier; ${stats.timing.source}`}
              >
                No sign-up · {stats.sample.files} sample PDFs · runs in under a minute
              </p>
            )}
          </div>
        </main>

        <footer className="pointer-events-auto flex items-center justify-between gap-3">
          <div className="ml-auto hidden items-center justify-end gap-2 font-mono text-[11px] tracking-[0.06em] text-ink-secondary sm:flex">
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
