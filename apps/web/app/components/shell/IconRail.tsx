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
      className="flex w-[82px] shrink-0 flex-col items-center gap-2 border-r border-border bg-surface pt-5 pb-4"
    >
      <div className="mb-6">
        <BrandOrb />
      </div>
      <ul className="flex list-none flex-col gap-2 p-0">
        {NAV.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex h-[60px] w-[62px] flex-col items-center justify-center gap-1.5 rounded-[16px] text-[11px] transition-colors duration-[120ms]',
                  isActive
                    ? 'bg-ink font-semibold text-ink-inverse shadow-rail-active'
                    : 'font-medium text-ink-secondary hover:bg-tray',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className="relative inline-flex">
                    <Icon aria-hidden="true" className="size-5" strokeWidth={1.5} />
                    {to === '/issues' && issueCount > 0 && (
                      <span
                        className={cn(
                          'absolute -top-1.5 -right-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10.5px] leading-none font-semibold text-ink tabular-nums',
                          isActive ? 'bg-variance' : 'bg-badge-idle',
                        )}
                      >
                        {issueCount}
                        <span className="sr-only"> open issues</span>
                      </span>
                    )}
                  </span>
                  {label}
                </>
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
          className="mt-auto flex h-[60px] w-[62px] flex-col items-center justify-center gap-1.5 rounded-[16px] text-[11px] font-medium text-ink-secondary transition-colors duration-[120ms] hover:bg-tray"
        >
          <CircleHelp aria-hidden="true" className="size-5" strokeWidth={1.5} />
          Help
        </button>
      )}
    </nav>
  );
}
