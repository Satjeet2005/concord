import { CornerDownLeft, FileText, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { cn } from '../../lib/cn';
import { Keycap } from '../ui/Keycap';
import { Modal } from '../ui/Overlay';
import { BrandOrb } from './BrandOrb';
import { NAV } from './IconRail';

export type PaletteInvoice = {
  id: string;
  vendorName: string | null;
  supplierName?: string | null;
  invoiceNumber: string | null;
};

/** Queue first: it is the landing screen. Short static descriptions, no data. */
const ABOUT: Record<string, string> = {
  '/queue': 'Triage and approve the batch',
  '/drop': 'Upload invoices and start a run',
  '/live': 'Watch a batch reconcile',
  '/issues': 'Exceptions that need a person',
  '/impact': 'Metrics from the ledger',
  '/evals': 'Detection quality by exception code',
};
const ORDER = ['/queue', '/drop', '/live', '/issues', '/impact', '/evals'];

type Item = {
  key: string;
  group: 'Screens' | 'Invoices';
  label: string;
  sub: string;
  to: string;
  icon: LucideIcon;
};

/**
 * ⌘K palette: screens and (when a batch is loaded) invoices. A combobox over a listbox: focus stays
 * in the input, arrows move the active option, Enter opens it, Esc closes (the Modal handles Esc).
 */
export function CommandPalette({
  open,
  onClose,
  invoices = [],
}: {
  open: boolean;
  onClose: () => void;
  invoices?: PaletteInvoice[];
}) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const listId = useId();

  useEffect(() => {
    if (open) {
      setQ('');
      setActive(0);
    }
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const needle = q.trim().toLowerCase();
    const screens: Item[] = ORDER.flatMap((to) => {
      const n = NAV.find((x) => x.to === to);
      return n
        ? [
            {
              key: to,
              group: 'Screens' as const,
              label: n.label,
              sub: ABOUT[to] ?? '',
              to,
              icon: n.icon,
            },
          ]
        : [];
    }).filter((i) => `${i.label} ${i.sub}`.toLowerCase().includes(needle));
    const inv: Item[] = invoices
      .filter((i) =>
        `${i.vendorName ?? i.supplierName ?? ''} ${i.invoiceNumber ?? ''}`
          .toLowerCase()
          .includes(needle),
      )
      .slice(0, 8)
      .map((i) => ({
        key: i.id,
        group: 'Invoices' as const,
        label: i.vendorName ?? i.supplierName ?? 'Unknown vendor',
        sub: [
          i.invoiceNumber,
          i.vendorName === null && i.supplierName ? 'not in vendor master' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        to: `/queue/${i.id}`,
        icon: FileText,
      }));
    return [...screens, ...inv];
  }, [q, invoices]);

  function go(i: number) {
    const it = items[i];
    if (!it) return;
    onClose();
    navigate(it.to);
  }

  return (
    <Modal
      bare
      open={open}
      onClose={onClose}
      title="Command palette"
      description="Jump to a screen or an invoice"
      className="top-[11vh]"
    >
      <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
        <BrandOrb size={26} />
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
          aria-label="Search screens and invoices"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(items.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              go(active);
            }
          }}
          placeholder="Jump to a screen or search invoices"
          className="h-8 flex-1 bg-transparent text-[14.5px] text-ink outline-none placeholder:text-ink-muted"
        />
        <Keycap tone="wash" className="w-auto min-w-[22px] px-1.5">
          Esc
        </Keycap>
      </div>
      {items.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13.5px] text-ink-secondary">
          Nothing matches “{q}”.
        </p>
      ) : (
        <div id={listId} role="listbox" aria-label="Results" className="max-h-80 overflow-auto p-2">
          {items.map((it, i) => {
            const Icon = it.icon;
            const first = i === 0 || items[i - 1]?.group !== it.group;
            return (
              <div key={it.key}>
                {first && (
                  <p className="px-3 pt-2 pb-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted">
                    {it.group}
                  </p>
                )}
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard is handled on the combobox input (aria-activedescendant) */}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(i)}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-[12px] px-3 py-2',
                    i === active && 'bg-surface-selected',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-[30px] shrink-0 items-center justify-center rounded-full',
                      i === active
                        ? 'bg-action-wash text-action-ink'
                        : 'bg-tray text-ink-secondary',
                    )}
                  >
                    <Icon className="size-4" strokeWidth={1.5} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium text-ink">
                      {it.label}
                    </span>
                    {it.sub && (
                      <span
                        className={cn(
                          'block truncate text-[12px] text-ink-muted',
                          it.group === 'Invoices' && 'font-mono',
                        )}
                      >
                        {it.sub}
                      </span>
                    )}
                  </span>
                  {i === active && (
                    <span
                      aria-hidden="true"
                      className="flex size-6 items-center justify-center rounded-[7px] bg-action-cta text-ink-inverse"
                    >
                      <CornerDownLeft className="size-3.5" />
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-4 border-t border-border bg-footer-wash px-5 py-2.5 text-[12px] text-ink-secondary">
        <span className="inline-flex items-center gap-1.5">
          <Keycap tone="white">↑</Keycap>
          <Keycap tone="white">↓</Keycap> move
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Keycap tone="white">↵</Keycap> open
        </span>
      </div>
    </Modal>
  );
}
