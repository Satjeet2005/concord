import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Skeleton';
import { cn } from '../../lib/cn';

/** One cited box: PDF points, top-left origin (the spans format), on a 1-based page. */
export type Box = { page: number; x: number; y: number; w: number; h: number };
export type ViewerField = { key: string; label: string; boxes: Box[] };

type PdfPage = {
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: {
    canvasContext: CanvasRenderingContext2D;
    viewport: unknown;
    canvas?: HTMLCanvasElement;
  }): {
    promise: Promise<void>;
    cancel(): void;
  };
};
type PdfDoc = { numPages: number; getPage(n: number): Promise<PdfPage>; destroy(): Promise<void> };

/**
 * Frees a loaded document or a loading task, whatever shape unpdf handed back. A cleanup that throws
 * takes the whole route down (it did, on the move to the next invoice), so every call is guarded.
 */
export function release(x: unknown): void {
  const o = x as { destroy?: unknown; loadingTask?: { destroy?: unknown } } | null | undefined;
  try {
    const target =
      typeof o?.destroy === 'function'
        ? o
        : typeof o?.loadingTask?.destroy === 'function'
          ? o.loadingTask
          : null;
    const r = (target?.destroy as (() => unknown) | undefined)?.call(target);
    if (r && typeof (r as Promise<unknown>).catch === 'function')
      void (r as Promise<unknown>).catch(() => {});
  } catch {
    // already gone
  }
}

const STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

/** True when field key `k` is the active key or sits under it (`line.2` covers `line.2.quantity`). */
export const covers = (active: string | null, k: string) =>
  active !== null && (k === active || k.startsWith(`${active}.`));

/**
 * Page canvas with page navigation, zoom and a box overlay. pdf.js is the build bundled with unpdf
 * (the version the API already runs), loaded on demand so it is its own chunk. Hovering a box reports
 * its field; clicking one reports it too. The field list is the keyboard route, so boxes stay out of
 * the tab order.
 */
export function DocumentViewer({
  url,
  headers,
  fields,
  activeKey,
  onHover,
  onPick,
  caption,
}: {
  /** One line above the toolbar, e.g. the file name and how many fields were grounded. */
  caption?: string | undefined;
  url: string;
  headers?: Record<string, string> | undefined;
  fields: ViewerField[];
  activeKey: string | null;
  onHover: (key: string | null) => void;
  onPick: (key: string) => void;
}) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [size, setSize] = useState<{ w: number; h: number; scale: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [avail, setAvail] = useState(0);

  useEffect(() => {
    let dead = false;
    let loaded: unknown = null;
    setDoc(null);
    setError(null);
    setPage(1);
    (async () => {
      const res = await fetch(url, headers ? { headers } : undefined);
      if (!res.ok) throw new Error(`Could not load the document (${res.status})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const { getDocumentProxy } = await import('unpdf');
      const proxy = await getDocumentProxy(bytes);
      // A load that finishes after unmount, or after the document id changed, is freed unused.
      if (dead) return release(proxy);
      loaded = proxy;
      setDoc(proxy as unknown as PdfDoc);
    })().catch((e: Error) => !dead && setError(e.message));
    return () => {
      dead = true;
      release(loaded);
    };
  }, [url, headers]);

  // Width available for "fit".
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail(el.clientWidth));
    ro.observe(el);
    setAvail(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || avail === 0) return;
    let task: { promise: Promise<void>; cancel(): void } | null = null;
    let dead = false;
    (async () => {
      const p = await doc.getPage(page);
      const base = p.getViewport({ scale: 1 });
      const scale = zoom === 'fit' ? (avail - 2) / base.width : zoom;
      const vp = p.getViewport({ scale });
      const c = canvas.current;
      if (!c || dead) return;
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      c.style.width = `${vp.width}px`;
      c.style.height = `${vp.height}px`;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      setSize({ w: vp.width, h: vp.height, scale });
      task = p.render({ canvasContext: ctx, viewport: vp, canvas: c });
      await task.promise;
    })().catch((e: Error & { name?: string }) => {
      if (e?.name !== 'RenderingCancelledException' && !dead) setError(e.message);
    });
    return () => {
      dead = true;
      task?.cancel();
    };
  }, [doc, page, zoom, avail]);

  // Hovering a field in the list can point at another page: follow it.
  useEffect(() => {
    if (!activeKey) return;
    const hit = fields.find((f) => covers(activeKey, f.key));
    const first = hit?.boxes[0];
    if (
      first &&
      !fields.some((f) => covers(activeKey, f.key) && f.boxes.some((b) => b.page === page))
    )
      setPage(first.page);
  }, [activeKey, fields, page]);

  const boxes = useMemo(
    () =>
      fields.flatMap((f) =>
        f.boxes.filter((b) => b.page === page).map((b, i) => ({ f, b, id: `${f.key}#${i}` })),
      ),
    [fields, page],
  );
  const scale = size?.scale ?? 1;
  const step = (dir: 1 | -1) => {
    const cur = zoom === 'fit' ? scale : zoom;
    const next =
      dir === 1
        ? STEPS.find((s) => s > cur + 0.01)
        : [...STEPS].reverse().find((s) => s < cur - 0.01);
    if (next) setZoom(next);
  };

  if (error)
    return (
      <div
        role="alert"
        className="rounded-card bg-surface p-6 text-[13px] text-ink-secondary shadow-card"
      >
        {error}
      </div>
    );

  return (
    <div className="rounded-tray bg-tray p-3">
      {caption && (
        <p className="px-1 pb-3 text-[13px] text-ink-secondary tabular-nums">{caption}</p>
      )}
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
          </Button>
          <span aria-live="polite" className="px-2 text-[12.5px] tabular-nums text-ink-secondary">
            Page {page} of {doc?.numPages ?? '…'}
          </span>
          <Button
            size="sm"
            aria-label="Next page"
            disabled={!doc || page >= doc.numPages}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" aria-label="Zoom out" onClick={() => step(-1)}>
            <Minus aria-hidden="true" className="size-4" />
          </Button>
          <span className="w-12 text-center text-[12.5px] tabular-nums text-ink-secondary">
            {Math.round(scale * 100)}%
          </span>
          <Button size="sm" aria-label="Zoom in" onClick={() => step(1)}>
            <Plus aria-hidden="true" className="size-4" />
          </Button>
          <Button size="sm" aria-pressed={zoom === 'fit'} onClick={() => setZoom('fit')}>
            Fit width
          </Button>
        </div>
      </div>
      <div
        ref={box}
        className="max-h-[calc(100vh-16rem)] overflow-auto rounded-[16px] bg-tray p-px"
      >
        {!doc && <Skeleton className="m-4 h-[60vh]" />}
        <div
          className={cn('relative', !doc && 'hidden')}
          style={size ? { width: size.w, height: size.h } : undefined}
        >
          <canvas
            ref={canvas}
            aria-label={`Page ${page} of the invoice`}
            role="img"
            className="block bg-white"
          />
          {size && (
            <div className="absolute inset-0">
              {boxes.map(({ f, b, id }) => {
                const on = covers(activeKey, f.key);
                return (
                  <button
                    key={id}
                    type="button"
                    tabIndex={-1}
                    aria-label={f.label}
                    data-field={f.key}
                    data-active={on || undefined}
                    onMouseEnter={() => onHover(f.key)}
                    onMouseLeave={() => onHover(null)}
                    onClick={() => onPick(f.key)}
                    style={{
                      left: b.x * scale - 2,
                      top: b.y * scale - 1,
                      width: b.w * scale + 4,
                      height: b.h * scale + 2,
                    }}
                    className={cn(
                      'absolute rounded-[3px] border transition-colors duration-[120ms]',
                      on
                        ? 'border-action-cta bg-action-cta/25'
                        : 'border-transparent hover:border-action-cta hover:bg-action-cta/15',
                    )}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
