import { useEffect, useRef } from 'react';
import avif1440 from '../../assets/landing/stage-1440.avif';
import webp1440 from '../../assets/landing/stage-1440.webp';
import avif2560 from '../../assets/landing/stage-2560.avif';
import webp2560 from '../../assets/landing/stage-2560.webp';
import type { Scene } from './useScene';

const ALT =
  'A pale studio with floating invoice sheets, a frosted glass sheet, a brushed-gold rupee disc and a glass bar of emerald and amber blocks.';

/**
 * The studio backdrop (AVIF, WebP fallback, two widths), 3D parallax on the pointer, the legibility
 * veil and the dust canvas. Parallax and dust run only while `motion` is true; with it off the image
 * is static and the canvas is not even mounted.
 */
export function Stage({ scene, motion }: { scene: Scene; motion: boolean }) {
  const bg = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bg.current;
    if (!motion || !el) return;
    el.style.willChange = 'transform';
    const off = scene.subscribe((p) => {
      el.style.transform = `translate3d(${-p.nx * 18}px, ${-p.ny * 12}px, 0) rotateX(${p.ny * 1.4}deg) rotateY(${-p.nx * 1.8}deg)`;
    });
    return () => {
      off();
      el.style.transform = '';
      el.style.willChange = '';
    };
  }, [scene, motion]);

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1] overflow-hidden bg-stage [perspective:1400px]"
      >
        <div ref={bg} className="absolute -inset-[4.5%] h-[109%] w-[109%]">
          <picture>
            <source
              type="image/avif"
              srcSet={`${avif1440} 1440w, ${avif2560} 2560w`}
              sizes="100vw"
            />
            <source
              type="image/webp"
              srcSet={`${webp1440} 1440w, ${webp2560} 2560w`}
              sizes="100vw"
            />
            <img
              src={webp2560}
              alt=""
              data-alt={ALT}
              fetchPriority="high"
              decoding="async"
              className="size-full select-none object-cover object-[center_48%]"
              draggable={false}
            />
          </picture>
        </div>
      </div>
      {motion && <Atmosphere scene={scene} />}
      <div aria-hidden="true" className="landing-veil pointer-events-none fixed inset-0 z-[4]" />
      <div aria-hidden="true" className="landing-grain" />
    </>
  );
}

type Dust = { x: number; y: number; vx: number; vy: number; r: number; c: number };

/** Sunlit dust that the pointer pushes away, plus a faint glow near the sapphire crystal. */
function Atmosphere({ scene }: { scene: Scene }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const css = getComputedStyle(document.documentElement);
    const colours = [
      'white',
      css.getPropertyValue('--color-action').trim() || 'white',
      css.getPropertyValue('--color-proven').trim() || 'white',
    ];
    let w = 0;
    let h = 0;
    let dust: Dust[] = [];
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(46, Math.max(22, (w * h) / 40000)));
      dust = Array.from({ length: n }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.2,
        vy: -Math.random() * 0.2,
        r: 0.8 + Math.random() * 1.8,
        c: Math.floor(Math.random() * colours.length),
      }));
    };
    resize();
    window.addEventListener('resize', resize);
    const off = scene.subscribe((p) => {
      ctx.clearRect(0, 0, w, h);
      // caustic glow around the crystal, stronger as the pointer approaches
      const gx = 0.83 * w - p.nx * 16;
      const gy = 0.61 * h - p.ny * 10;
      const near = Math.max(0, 1 - Math.hypot(p.x - gx, p.y - gy) / 420);
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, 180);
      g.addColorStop(0, `rgba(68, 125, 233, ${0.08 + near * 0.14})`);
      g.addColorStop(1, 'rgba(33, 142, 98, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - 180, gy - 180, 360, 360);
      for (const d of dust) {
        const dx = d.x - p.x;
        const dy = d.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 135 && dist > 0.1) {
          const f = (1 - dist / 135) * 0.55;
          d.vx += (dx / dist) * f;
          d.vy += (dy / dist) * f;
        }
        d.vx *= 0.96;
        d.vy = d.vy * 0.96 - 0.008;
        d.x += d.vx;
        d.y += d.vy;
        if (d.y < -4) d.y = h + 4;
        if (d.x < -4) d.x = w + 4;
        if (d.x > w + 4) d.x = -4;
        if (d.y > h + 8) d.y = -4;
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = colours[d.c] ?? 'white';
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    });
    return () => {
      off();
      window.removeEventListener('resize', resize);
      ctx.clearRect(0, 0, w, h);
    };
  }, [scene]);
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[3]">
      <canvas ref={ref} data-testid="atmosphere" className="size-full" />
    </div>
  );
}
