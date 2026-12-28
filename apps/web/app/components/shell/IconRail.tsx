import {
  Activity,
  CircleHelp,
  Layers,
  type LucideIcon,
  ShieldCheck,
  TrendingUp,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { NavLink } from 'react-router';
import { cn } from '../../lib/cn';
import { BrandOrb } from './BrandOrb';

export const NAV: { to: string; label: string; icon: LucideIcon; shortcut?: string }[] = [
  { to: '/drop', label: 'Drop', icon: Upload },
  { to: '/live', label: 'Live', icon: Activity },
  { to: '/queue', label: 'Queue', icon: Layers },
  { to: '/issues', label: 'Issues', icon: TriangleAlert },
  { to: '/impact', label: 'Impact', icon: TrendingUp },
  { to: '/evals', label: 'Evals', icon: ShieldCheck },
];

/**
 * 82px left rail. Policy and Help from the prototype are not here: the PRD has no policy read
 * endpoint (G15) and no help content. `issueCount` badges Issues when the batch has exceptions.
 */
export function IconRail({ issueCount = 0, onHelp }: { issueCount?: number; onHelp?: () => void }) {
  return (
    <nav
      aria-label="Main"
      className="flex w-[82px] shrink-0 flex-col items-center gap-2 border-r border-border bg-surface py-4"
    >
      <div className="mb-4">
        <BrandOrb />
      </div>
      <ul className="flex list-none flex-col gap-1.5 p-0">
        {NAV.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              className={({ isActive }) =>
                cn(
                  'relative flex h-[60px] w-[62px] flex-col items-center justify-center gap-1 rounded-[16px] text-[11px] font-medium transition-colors duration-[120ms]',
                  isActive
                    ? 'bg-ink text-ink-inverse shadow-rail-active'
                    : 'text-ink-secondary hover:bg-tray',
                )
              }
            >
              <Icon aria-hidden="true" className="size-5" strokeWidth={1.5} />
              {label}
              {to === '/issues' && issueCount > 0 && (
                <span className="absolute top-1.5 right-2 flex min-w-4 items-center justify-center rounded-full bg-variance px-1 text-[10px] leading-4 font-semibold text-ink tabular-nums">
                  {issueCount}
                  <span className="sr-only"> open issues</span>
                </span>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
      {onHelp && (
        <button
          type="button"
          onClick={onHelp}
          aria-keyshortcuts="?"
          className="mt-auto flex h-[60px] w-[62px] flex-col items-center justify-center gap-1 rounded-[16px] text-[11px] font-medium text-ink-secondary transition-colors duration-[120ms] hover:bg-tray"
        >
          <CircleHelp aria-hidden="true" className="size-5" strokeWidth={1.5} />
          Help
        </button>
      )}
    </nav>
  );
}
