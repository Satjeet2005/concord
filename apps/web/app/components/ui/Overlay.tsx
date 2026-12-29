import { X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useId, useRef } from 'react';
import { cn } from '../../lib/cn';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { Keycap } from './Keycap';

const EASE = [0.16, 1, 0.3, 1] as const;

type OverlayProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  description?: string;
  /** No visible header: the title is read by assistive tech only (the command palette). */
  bare?: boolean;
  /** A mark shown before the title (the Ask drawer's brand tile). */
  icon?: ReactNode;
};

function Panel({
  open,
  onClose,
  title,
  description,
  children,
  className,
  from,
  bare,
  icon,
}: OverlayProps & { className: string; from: 'center' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const reduce = useReducedMotion();
  useFocusTrap(ref, open, onClose);
  const hidden = from === 'right' ? { x: 48, opacity: 0 } : { y: 12, opacity: 0 };
  const shown = { x: 0, y: 0, opacity: 1 };
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50">
          <motion.div
            className="absolute inset-0 bg-ink/25 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.12 : 0.2, ease: EASE }}
            onClick={onClose}
            aria-hidden="true"
          />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? `${titleId}-d` : undefined}
            tabIndex={-1}
            className={className}
            initial={reduce ? { opacity: 0 } : hidden}
            animate={shown}
            exit={reduce ? { opacity: 0 } : hidden}
            transition={{ duration: reduce ? 0.12 : 0.2, ease: EASE }}
          >
            {bare ? (
              <h2 id={titleId} className="sr-only">
                {title}
              </h2>
            ) : (
              <div className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
                {icon}
                <div className="min-w-0 flex-1">
                  <h2 id={titleId} className="text-[16px] font-medium text-ink">
                    {title}
                  </h2>
                  {description && (
                    <p id={`${titleId}-d`} className="text-[12px] text-ink-muted">
                      {description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-tray px-3 text-[12px] text-ink-secondary"
                >
                  <Keycap tone="wash" className="w-auto min-w-[22px] px-1">
                    Esc
                  </Keycap>
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </div>
            )}
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/** Centred dialog (560px), used by the command palette and confirmations. */
export function Modal(props: OverlayProps & { className?: string }) {
  return (
    <Panel
      {...props}
      from="center"
      className={cn(
        'absolute top-[14vh] left-1/2 w-[min(560px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-card bg-surface shadow-popover',
        props.className,
      )}
    />
  );
}

/** Right slide-over (580px), used by Ask. */
export function Drawer(props: OverlayProps & { className?: string }) {
  return (
    <Panel
      {...props}
      from="right"
      className={cn(
        'absolute top-0 right-0 flex h-full w-[min(580px,100vw)] flex-col bg-canvas shadow-popover',
        props.className,
      )}
    />
  );
}
