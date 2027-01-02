import { useEffect, useRef, useState } from 'react';

export type Pointer = { x: number; y: number; nx: number; ny: number };
type Tick = (p: Pointer) => void;

/** True when the visitor asked for less motion. */
export function usePrefersReducedMotion(): boolean {
  const [r, setR] = useState(
    () =>
      typeof window !== 'undefined' &&
      !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const m = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!m) return;
    const on = () => setR(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return r;
}

/** True on touch and other coarse or hover-less pointers, where the custom cursor is not drawn at all. */
export function useCoarsePointer(): boolean {
  const q = '(hover: none), (pointer: coarse)';
  const [c, setC] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches,
  );
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setC(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return c;
}

/**
 * One animation loop for the whole landing page: the pointer, smoothed (lerp 0.055), handed to every
 * subscriber each frame. It runs only while `enabled` (motion allowed) and the tab is visible, so a
 * reduced-motion visitor or a hidden tab costs nothing. Components subscribe with `subscribe(fn)`.
 */
export function useScene(enabled: boolean) {
  const subs = useRef(new Set<Tick>());
  const target = useRef({ nx: 0, ny: 0, x: 0, y: 0 });
  const cur = useRef<Pointer>({ x: 0, y: 0, nx: 0, ny: 0 });

  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      target.current = {
        x: e.clientX,
        y: e.clientY,
        nx: (e.clientX / window.innerWidth) * 2 - 1,
        ny: (e.clientY / window.innerHeight) * 2 - 1,
      };
    };
    const frame = () => {
      const c = cur.current;
      const t = target.current;
      c.x += (t.x - c.x) * 0.16;
      c.y += (t.y - c.y) * 0.16;
      c.nx += (t.nx - c.nx) * 0.055;
      c.ny += (t.ny - c.ny) * 0.055;
      for (const fn of subs.current) fn(c);
      raf = requestAnimationFrame(frame);
    };
    const visibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(frame);
    };
    window.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [enabled]);

  return useRef({
    subscribe(fn: Tick) {
      subs.current.add(fn);
      return () => void subs.current.delete(fn);
    },
  }).current;
}
export type Scene = ReturnType<typeof useScene>;
