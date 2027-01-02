import { Search, Upload } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useMatches } from 'react-router';
import { useCurrentBatchId } from '../../data/hooks';
import { AskPanel } from '../../features/ask/AskPanel';
import { SampleIcon } from '../../features/drop/SampleIcon';
import { useSampleBatch } from '../../features/drop/useSampleBatch';
import { HeaderSlot } from '../../lib/headerSlot';
import { useHotkeys } from '../../lib/keyboard';
import { useSession } from '../../lib/session';
import { Button } from '../ui/Button';
import { Keycap } from '../ui/Keycap';
import { Drawer } from '../ui/Overlay';
import { BrandOrb } from './BrandOrb';
import { CommandPalette, type PaletteInvoice } from './CommandPalette';
import { IconRail } from './IconRail';
import { PageHeader } from './PageHeader';
import { PreloadLive } from './PreloadLive';
import { RoleHint } from './RoleHint';
import { RoleSwitcher } from './RoleSwitcher';
import { ShortcutsSheet } from './ShortcutsSheet';

/**
 * Rail, utility pills, ⌘K, Ask drawer, and the outlet. The Ask drawer is the ledger-query surface
 * (G10): `AskPanel` streams verified answers from `POST /v1/ask`.
 * There is no notifications bell (G9) and no Upload pill on Issues (the Drop route is in the rail).
 */
type PageHandle = { title: string; subtitle?: string; slot?: boolean };

export function AppShell({
  issueCount = 0,
  invoices,
  banners,
  issuesSubtitle,
}: {
  issueCount?: number;
  invoices?: PaletteInvoice[];
  banners?: ReactNode;
  /** "N need your call · ₹X at risk", shown under the title on Issues (the prototype's held total). */
  issuesSubtitle?: string | undefined;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [palette, setPalette] = useState(false);
  const [ask, setAsk] = useState(false);
  const [help, setHelp] = useState(false);
  const handle = [...useMatches()]
    .reverse()
    .find((m) => (m.handle as PageHandle | undefined)?.title)?.handle as PageHandle | undefined;
  const { pathname } = useLocation();
  const { admin } = useSession();
  const { sample, sampling } = useSampleBatch();
  const { batchId } = useCurrentBatchId();
  // Upload lives on Drop; the prototype hides the pill on Issues and it would be redundant on Drop.
  const ownHeader = handle?.slot === true;
  const showUpload = pathname !== '/issues' && pathname !== '/drop' && !ownHeader;
  // Live with no batch draws its own "Run the sample batch" (and its starting and failure views), so
  // the visitor's header pill would be a second one, and would pop in while the request is pending.
  const liveWithoutBatch = pathname === '/live' && !batchId;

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
        key: '?',
        handler: (e: KeyboardEvent) => {
          e.preventDefault();
          setHelp(true);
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
    <HeaderSlot.Provider value={slot}>
      <PreloadLive />
      <div className="flex min-h-dvh bg-canvas">
        <IconRail issueCount={issueCount} onHelp={() => setHelp(true)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="sticky top-0 z-30 bg-canvas/90 backdrop-blur-md">
            <div className="mx-auto w-full max-w-[1440px] px-7 pt-5 pb-4">
              <PageHeader
                title={handle?.title ?? ''}
                onSlot={ownHeader ? setSlot : undefined}
                below={<RoleHint />}
                subtitle={
                  pathname === '/issues' && issuesSubtitle ? issuesSubtitle : handle?.subtitle
                }
                actions={
                  <>
                    {showUpload &&
                      (admin ? (
                        <Link
                          to="/drop"
                          className="inline-flex h-11 items-center gap-2 rounded-full bg-surface px-5 text-[13.5px] font-medium text-ink shadow-pill transition-colors duration-[120ms] hover:bg-surface-subtle"
                        >
                          <Upload aria-hidden="true" className="size-4" />
                          Upload invoices
                        </Link>
                      ) : (
                        // Visitors cannot upload (public demo): the pill starts the sample batch.
                        !liveWithoutBatch && (
                          <button
                            type="button"
                            onClick={() => void sample()}
                            disabled={sampling}
                            className="inline-flex h-11 items-center gap-2 rounded-full bg-surface px-5 text-[13.5px] font-medium text-ink shadow-pill transition-colors duration-[120ms] hover:bg-surface-subtle disabled:opacity-60"
                          >
                            <SampleIcon sampling={sampling} />
                            {sampling ? 'Starting…' : 'Run the sample batch'}
                          </button>
                        )
                      ))}
                    {ownHeader ? (
                      <button
                        type="button"
                        onClick={() => setPalette(true)}
                        aria-label="Search screens and invoices"
                        aria-keyshortcuts="Control+K Meta+K /"
                        className="inline-flex size-11 items-center justify-center rounded-full bg-surface text-ink shadow-pill transition-colors duration-[120ms] hover:bg-surface-subtle"
                      >
                        <Search aria-hidden="true" className="size-[17px]" />
                      </button>
                    ) : (
                      <>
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
                          icon={
                            <span
                              aria-hidden="true"
                              className="concord-orb size-[22px] rounded-full"
                            />
                          }
                        >
                          Ask Concord
                        </Button>
                      </>
                    )}
                    <RoleSwitcher />
                  </>
                }
              />
            </div>
          </div>
          <div className="mx-auto flex w-full max-w-[1440px] min-w-0 flex-1 flex-col gap-4 px-7 pb-8">
            {banners && <div className="flex flex-col gap-2">{banners}</div>}
            <main id="main" className="flex min-w-0 flex-1 flex-col gap-4">
              <Outlet />
            </main>
          </div>
        </div>
        <CommandPalette
          open={palette}
          onClose={() => setPalette(false)}
          {...(invoices ? { invoices } : {})}
        />
        <ShortcutsSheet open={help} onClose={() => setHelp(false)} />
        <Drawer
          open={ask}
          onClose={() => setAsk(false)}
          title="Ask Concord"
          icon={<BrandOrb size={34} />}
          description="Read-only questions about the ledger"
        >
          <AskPanel onNavigate={() => setAsk(false)} />
        </Drawer>
      </div>
    </HeaderSlot.Provider>
  );
}
