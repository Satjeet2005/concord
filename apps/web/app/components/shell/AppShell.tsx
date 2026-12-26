import { Search, Sparkles } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Outlet } from 'react-router';
import { useHotkeys } from '../../lib/keyboard';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Keycap } from '../ui/Keycap';
import { Drawer } from '../ui/Overlay';
import { CommandPalette, type PaletteInvoice } from './CommandPalette';
import { IconRail } from './IconRail';
import { RoleSwitcher } from './RoleSwitcher';

/**
 * Rail, utility pills, ⌘K, Ask drawer, and the outlet. The Ask drawer is the ledger-query surface
 * (G10); its content arrives with U-09, so it shows an honest empty state until then.
 * There is no notifications bell (G9) and no Upload pill on Issues (the Drop route is in the rail).
 */
export function AppShell({
  issueCount = 0,
  invoices,
  banners,
}: {
  issueCount?: number;
  invoices?: PaletteInvoice[];
  banners?: ReactNode;
}) {
  const [palette, setPalette] = useState(false);
  const [ask, setAsk] = useState(false);

  const keys = useMemo(
    () => [
      {
        key: 'k',
        meta: true,
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          setPalette(true);
        },
      },
      {
        key: '/',
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          setPalette(true);
        },
      },
    ],
    [],
  );
  useHotkeys(keys);

  return (
    <div className="flex min-h-dvh bg-canvas">
      <IconRail issueCount={issueCount} />
      <div className="flex min-w-0 flex-1 flex-col gap-4 px-8 pb-8">
        <div className="flex items-center justify-end gap-3 pt-4">
          <Button
            onClick={() => setPalette(true)}
            aria-keyshortcuts="Control+K Meta+K /"
            icon={<Search aria-hidden="true" className="size-4" />}
            className="min-w-72 justify-start font-normal text-ink-secondary"
          >
            Search screens and invoices
            <span className="ml-auto">
              <Keycap tone="wash">/</Keycap>
            </span>
          </Button>
          <Button
            onClick={() => setAsk(true)}
            icon={<Sparkles aria-hidden="true" className="size-4 text-action-ink" />}
          >
            Ask Concord
          </Button>
          <RoleSwitcher />
        </div>
        {banners && <div className="flex flex-col gap-2">{banners}</div>}
        <main id="main" className="flex min-w-0 flex-1 flex-col gap-4">
          <Outlet />
        </main>
      </div>
      <CommandPalette
        open={palette}
        onClose={() => setPalette(false)}
        {...(invoices ? { invoices } : {})}
      />
      <Drawer
        open={ask}
        onClose={() => setAsk(false)}
        title="Ask Concord"
        description="Read-only questions about the ledger"
      >
        <EmptyState icon={Sparkles} title="Ask is coming">
          Ledger questions with citations arrive in the Ask ticket (U-09).
        </EmptyState>
      </Drawer>
    </div>
  );
}
