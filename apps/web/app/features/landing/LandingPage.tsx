import { ArrowUpRight } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useSampleBatch } from '../drop/useSampleBatch';
import { Brand } from './Brand';
import { Cursor } from './Cursor';
import { Hotspots } from './Hotspots';
import { IndexOverlay } from './IndexOverlay';
import { InfoModal, type ModalKey } from './InfoModal';
import { Stage } from './Stage';
import { apportion, splitLabel, stats } from './stats';
import { Trace } from './Trace';
import { usePrefersReducedMotion, useScene } from './useScene';

const BLOCKS = 40;
const BLOCK_CLS: Record<string, string> = {
  ready: 'bg-proven-block',
  exception: 'bg-variance',
  on_hold: 'bg-waffle-held-live',
};
const ROUTE_LABEL: Record<string, string> = {
  ready: 'ready',
  exception: 'exception',
  on_hold: 'on hold',
};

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
  const [userMotion, setUserMotion] = useState(true);
  const motion = userMotion && !reduced;
  const scene = useScene(motion);
  const magnet = useMagnetic(motion);
  const [mode, setMode] = useState<'overview' | 'trace'>('overview');
  const [indexOpen, setIndexOpen] = useState(false);
  const [modal, setModal] = useState<ModalKey | null>(null);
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

  const routes = stats.routes;
  const blocks = routes ? apportion(routes, BLOCKS) : null;
  const trace = mode === 'trace';
  const strip = Object.entries(blocks ?? {}).flatMap(([route, n]) =>
    Array.from({ length: n }, (_, i) => ({ id: `${route}-${i}`, route })),
  );

  return (
    <div
      className={`${motion ? 'motion-on' : ''} relative min-h-dvh text-ink md:h-dvh md:overflow-hidden`}
    >
      <Stage scene={scene} motion={motion} />
      <Hotspots visible={!trace} onOpen={setModal} />
      <Trace scene={scene} motion={motion} active={trace} />
      {motion && <Cursor scene={scene} kind={trace ? 'ring' : 'lens'} />}

      <div className="pointer-events-none relative z-20 flex min-h-dvh flex-col justify-between px-6 py-6 sm:px-10 sm:py-8 md:fixed md:inset-0">
        <header className="pointer-events-auto flex items-center justify-between">
          <Brand onClick={() => setMode('overview')} />
          <nav className="flex items-center gap-5 sm:gap-7" aria-label="Landing">
            {(
              [
                ['demo', 'Live demo'],
                ['evals', 'Eval gate'],
                ['arch', 'Architecture'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setModal(k)}
                className="hidden cursor-pointer border-0 bg-transparent text-[13.5px] text-ink/80 transition-colors hover:text-ink sm:inline-block"
              >
                {label}
              </button>
            ))}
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
          className={`flex flex-1 flex-col items-center justify-center px-2 py-10 text-center transition-opacity duration-500 ${trace ? 'invisible opacity-0' : ''}`}
        >
          <div className="pointer-events-auto max-w-3xl">
            <div
              className="landing-reveal mb-4 font-mono text-[10.5px] tracking-[0.14em] text-ink/75 uppercase sm:text-[11px]"
              style={delay(0.08)}
            >
              AI three-way match for Indian accounts payable
            </div>
            <h1
              ref={title}
              className="landing-reveal leading-[1.01] select-none"
              style={delay(0.18)}
            >
              <span className="block text-[clamp(2.65rem,5.8vw,5.1rem)] font-normal tracking-[-0.038em] text-ink-secondary">
                Proving every
              </span>
              <span className="mt-0.5 block text-[clamp(2.65rem,5.8vw,5.1rem)] font-medium tracking-[-0.042em] text-ink">
                rupee in seconds.
              </span>
            </h1>
            <p
              className="landing-reveal mx-auto mt-4 max-w-[530px] text-[14px] leading-[1.5] text-ink-secondary sm:text-[15px]"
              style={delay(0.18)}
            >
              The LLM reads and explains; deterministic code checks GSTIN, runs 3-way math, and
              cites every PDF span.
            </p>

            <div
              className="landing-reveal mt-6 flex flex-wrap items-center justify-center gap-3"
              style={delay(0.3)}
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
              className="landing-reveal mx-auto mt-6 block w-full max-w-[412px] cursor-pointer rounded-[18px] border-0 bg-surface/92 px-4 py-3 text-left shadow-sticky backdrop-blur-md transition-colors hover:bg-surface"
              style={delay(0.44)}
            >
              <div className="mb-2 flex items-center justify-between gap-3 text-[11.5px]">
                <span className="font-mono text-[10px] tracking-[0.07em] text-ink-muted uppercase">
                  {splitLabel()}
                </span>
                {routes && (
                  <span className="font-medium text-proven-ink tabular-nums">
                    {routes.ready} ready · {(routes.exception ?? 0) + (routes.on_hold ?? 0)} need a
                    person
                  </span>
                )}
              </div>
              {blocks && (
                <div
                  className="flex items-center gap-[2.5px]"
                  role="img"
                  aria-label={`Expected routes of the ${splitLabel()}: ${Object.entries(
                    routes ?? {},
                  )
                    .map(([k, v]) => `${v} ${ROUTE_LABEL[k] ?? k}`)
                    .join(', ')}`}
                >
                  {strip.map((b) => (
                    <span
                      key={b.id}
                      className={`h-[14px] flex-1 rounded-[2.5px] ${BLOCK_CLS[b.route] ?? 'bg-waffle-held'}`}
                    />
                  ))}
                </div>
              )}
              <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-border pt-2 text-[11px] tabular-nums">
                <span className="text-ink-muted">
                  No sign-up
                  {stats.sample &&
                    ` · sample batch: ${stats.sample.files} files, ${stats.sample.cases} cases`}
                </span>
                <span className="font-mono text-[10.5px] font-medium text-proven-ink">
                  {stats.falseApprovals} false approvals
                </span>
              </div>
            </button>
          </div>
        </main>

        <footer className="pointer-events-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              ref={magnet}
              type="button"
              aria-pressed={userMotion}
              aria-label={userMotion ? 'Turn motion off' : 'Turn motion on'}
              title={reduced ? 'Your system asks for reduced motion' : 'Motion'}
              disabled={reduced}
              onClick={() => setUserMotion((v) => !v)}
              className="flex size-10 cursor-pointer items-center justify-center rounded-full border-0 bg-surface/90 shadow-pill hover:bg-surface disabled:cursor-default"
            >
              <span className={`size-2.5 rounded-full ${motion ? 'bg-proven' : 'bg-ink-faint'}`} />
            </button>
            <button
              ref={magnet}
              type="button"
              onClick={() => setModal('evals')}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-white/60 bg-white/70 px-4 text-[12.5px] font-medium text-ink backdrop-blur-md hover:bg-white/85"
            >
              <span className="tabular-nums">{stats.falseApprovals} false approvals</span>
              <span className="hidden text-ink md:inline">· {splitLabel()}</span>
            </button>
          </div>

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

          <div className="hidden items-center gap-2 font-mono text-[11px] tracking-[0.06em] text-ink-secondary sm:flex">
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
