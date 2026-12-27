import { ArrowUpRight, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useSampleBatch } from '../drop/useSampleBatch';
import { Brand } from './Brand';
import { SCREENS } from './screens';
import { pct, splitLabel, stats } from './stats';

/** The `••` directory: one row per real route, 1 to N to jump, Esc to close. */
export function IndexOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const closeRef = useRef<HTMLButtonElement>(null);
  const cta = useSampleBatch();

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      const s = Number.isInteger(n) ? SCREENS[n - 1] : undefined;
      if (s) navigate(s.path);
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [open, onClose, navigate]);

  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Screens"
      className="fixed inset-0 z-40 flex flex-col justify-between overflow-y-auto bg-canvas/[0.96] px-5 py-5 backdrop-blur-md sm:px-10 sm:py-7"
    >
      <div className="mx-auto flex w-full max-w-[920px] shrink-0 items-center justify-between">
        <Brand />
        <div className="flex items-center gap-2.5">
          <span className="hidden items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-[12px] tabular-nums text-ink-secondary sm:inline-flex">
            <span className="size-2 rounded-full bg-proven" />
            {splitLabel()} · {stats.falseApprovals} false approvals
          </span>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close the screen index"
            className="inline-flex h-[38px] items-center gap-2 rounded-full border border-border bg-surface px-3.5 text-[12.5px] shadow-pill"
          >
            <span className="font-mono text-[10.5px] text-ink-muted">Esc</span>
            <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="mx-auto my-auto w-full max-w-[920px] py-4">
        <div className="overflow-hidden rounded-[22px] bg-surface shadow-popover">
          <div className="h-1.5 border-b border-card-border bg-hatch-emerald" />
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
            <div>
              <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-ink-muted">
                The {SCREENS.length} screens of the workspace
              </div>
              <div className="mt-0.5 text-[17px] font-medium tracking-[-0.02em] text-ink">
                Jump to any stage of the reconciliation
              </div>
            </div>
          </div>
          <ul className="m-0 list-none divide-y divide-row-border p-0">
            {SCREENS.map((s, i) => (
              <li key={s.path}>
                <button
                  type="button"
                  onClick={() => navigate(s.path)}
                  className="group flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-3 text-left transition-colors hover:bg-surface-selected sm:px-6"
                >
                  <span className="flex min-w-0 items-center gap-3.5">
                    <span className="w-5 shrink-0 font-mono text-[11px] text-ink-muted">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] border border-border bg-tray text-ink-secondary group-hover:bg-surface group-hover:text-action-ink">
                      <s.icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[14.5px] font-medium tracking-[-0.015em] text-ink">
                        {s.title}
                      </span>
                      <span className="block truncate text-[12px] text-ink-muted">{s.about}</span>
                    </span>
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-ink-faint group-hover:text-action-ink"
                  />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-subtle px-5 py-3 sm:px-6">
            <span className="text-[12px] text-ink-muted">
              Workers, Workflows, D1 and Gemini behind AI Gateway; the rules are plain TypeScript.
            </span>
            <button
              type="button"
              onClick={() => void cta.sample()}
              disabled={cta.sampling}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-action-cta px-4 text-[13px] font-medium text-ink-inverse hover:bg-action-cta-hover disabled:opacity-60"
            >
              {cta.sampling ? 'Loading the sample…' : 'Load sample batch'}
            </button>
          </div>
        </div>
        {cta.limit && (
          <p
            role="alert"
            className="mt-3 rounded-[14px] bg-variance-wash px-4 py-2.5 text-[13px] text-variance-ink"
          >
            {cta.limit}
          </p>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-[920px] shrink-0 items-center justify-between font-mono text-[11px] tracking-[0.06em] text-ink-secondary">
        <span>Press 1 to {SCREENS.length} to jump directly to a screen</span>
        <span className="hidden sm:inline">
          {pct(stats.metrics.fieldAccuracy)} field accuracy · {splitLabel()}
        </span>
      </div>
    </div>
  );
}
