import { useEffect, useRef, useState } from 'react';
import type { Scene } from './useScene';

/**
 * A soft lens that trails the pointer over the backdrop, a hairline ring in trace mode. Over an
 * element marked `data-cursor` it morphs into a white pill carrying that element's label, and back
 * when the pointer leaves. It is decoration only: the native cursor and the focus ring stay, it
 * never takes a click (pointer-events: none), and the label is also the element's accessible name.
 * It only runs with motion on and a fine pointer; the page does not render it otherwise.
 */
export function Cursor({ scene, kind }: { scene: Scene; kind: 'lens' | 'ring' }) {
  const ref = useRef<HTMLDivElement>(null);
  // The text stays after the pill leaves, so it fades out instead of vanishing mid-morph.
  const [pill, setPill] = useState<{ text: string; on: boolean }>({ text: '', on: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const off = scene.subscribe((p) => {
      el.style.opacity = '1';
      el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`;
    });
    return off;
  }, [scene]);

  useEffect(() => {
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const hit =
        e.target instanceof Element ? e.target.closest<HTMLElement>('[data-cursor]') : null;
      const text = hit?.dataset.cursor;
      setPill((cur) =>
        text
          ? cur.on && cur.text === text
            ? cur
            : { text, on: true }
          : cur.on
            ? { ...cur, on: false }
            : cur,
      );
    };
    const leave = () => setPill((cur) => (cur.on ? { ...cur, on: false } : cur));
    document.addEventListener('pointerover', over, { passive: true });
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      document.removeEventListener('pointerover', over);
      document.documentElement.removeEventListener('pointerleave', leave);
    };
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-kind={pill.on ? 'pill' : kind}
      data-testid="cursor"
      className="landing-cursor pointer-events-none fixed top-0 left-0 z-[60] flex items-center justify-center opacity-0 backdrop-blur-[2px]"
    >
      <span className="landing-cursor-label" data-testid="cursor-label">
        {pill.text}
      </span>
    </div>
  );
}
