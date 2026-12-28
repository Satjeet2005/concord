import { useEffect, useRef } from 'react';
import type { Scene } from './useScene';

/**
 * A soft lens that trails the pointer over the backdrop, a hairline ring in trace mode. It never
 * replaces the native cursor or the focus ring, only runs with motion on and a fine pointer, and is
 * hidden by CSS on touch.
 */
export function Cursor({ scene, kind }: { scene: Scene; kind: 'lens' | 'ring' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const off = scene.subscribe((p) => {
      el.style.opacity = '1';
      el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`;
    });
    return off;
  }, [scene]);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-kind={kind}
      data-testid="cursor"
      className="landing-cursor pointer-events-none fixed top-0 left-0 z-[60] rounded-full opacity-0 backdrop-blur-[2px]"
    />
  );
}
