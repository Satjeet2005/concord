import {
  AlertTriangle,
  Check,
  Info,
  type LucideIcon,
  Pause,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type PillTone = 'proven' | 'variance' | 'action' | 'blocked' | 'neutral';

const TONES: Record<PillTone, { box: string; icon: LucideIcon }> = {
  proven: { box: 'bg-proven-wash text-proven-ink', icon: Check },
  variance: {
    box: 'bg-variance-wash text-variance-ink border border-variance-border',
    icon: AlertTriangle,
  },
  action: { box: 'bg-action-wash text-action-ink', icon: Sparkles },
  blocked: {
    box: 'bg-blocked-wash text-blocked-ink border border-blocked-border',
    icon: ShieldAlert,
  },
  neutral: { box: 'bg-muted-pill text-ink-secondary', icon: Pause },
};

/** Status is never colour alone: every pill carries an icon and a word. */
export function StatusPill({
  tone,
  children,
  icon,
  className,
}: {
  tone: PillTone;
  children: ReactNode;
  icon?: LucideIcon | null;
  className?: string;
}) {
  const Icon = icon === null ? null : (icon ?? TONES[tone].icon ?? Info);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-3 py-[7px] text-[12.5px] font-medium leading-none',
        TONES[tone].box,
        className,
      )}
    >
      {Icon && <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />}
      {children}
    </span>
  );
}
