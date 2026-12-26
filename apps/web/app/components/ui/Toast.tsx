import { AlertTriangle, Check, Info } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import { cn } from '../../lib/cn';

type Tone = 'success' | 'error' | 'info';
type ToastItem = { id: number; tone: Tone; message: string };
type Ctx = { toast: (message: string, tone?: Tone) => void };

const ToastContext = createContext<Ctx | null>(null);

export function useToast(): Ctx {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast needs a <ToastProvider>');
  return ctx;
}

const ICON = { success: Check, error: AlertTriangle, info: Info };
const TONE = { success: 'text-proven-ink', error: 'text-blocked-ink', info: 'text-action-ink' };

export function ToastProvider({ children, ttlMs = 5000 }: { children: ReactNode; ttlMs?: number }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const reduce = useReducedMotion();
  const toast = useCallback(
    (message: string, tone: Tone = 'info') => {
      const id = next.current++;
      setItems((xs) => [...xs, { id, tone, message }]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), ttlMs);
    },
    [ttlMs],
  );
  const value = useMemo(() => ({ toast }), [toast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* One polite live region: errors read the same as successes, the icon and the word carry the tone. */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed right-6 bottom-6 z-[60] flex flex-col gap-2"
      >
        <AnimatePresence>
          {items.map((t) => {
            const Icon = ICON[t.tone];
            return (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: reduce ? 0 : 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reduce ? 0.12 : 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-surface py-2.5 pr-5 pl-3.5 text-[13.5px] text-ink shadow-popover"
              >
                <Icon aria-hidden="true" className={cn('size-4', TONE[t.tone])} />
                {t.message}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
