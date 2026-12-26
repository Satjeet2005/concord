import { CornerDownLeft, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { cn } from '../../lib/cn';
import { Keycap } from '../ui/Keycap';
import { Modal } from '../ui/Overlay';
import { NAV } from './IconRail';

export type PaletteInvoice = {
  id: string;
  vendorName: string | null;
  invoiceNumber: string | null;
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
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setActive(0);
    }
  }, [open]);

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const screens = NAV.filter((n) => n.label.toLowerCase().includes(needle)).map((n) => ({
      key: n.to,
      group: 'Screens',
      label: n.label,
      to: n.to,
    }));
    const inv = invoices
      .filter((i) =>
        `${i.vendorName ?? ''} ${i.invoiceNumber ?? ''}`.toLowerCase().includes(needle),
      )
      .slice(0, 8)
      .map((i) => ({
        key: i.id,
        group: 'Invoices',
        label: `${i.vendorName ?? 'Unknown vendor'} ${i.invoiceNumber ?? ''}`.trim(),
        to: `/queue/${i.id}`,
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
      open={open}
      onClose={onClose}
      title="Command palette"
      description="Jump to a screen or an invoice"
    >
      <div className="flex items-center gap-3 border-b border-border px-5 py-3">
        <Search aria-hidden="true" className="size-4 text-ink-muted" />
        <input
          ref={input}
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
          placeholder="Search screens and invoices"
          className="h-9 flex-1 bg-transparent text-[14.5px] text-ink outline-none placeholder:text-ink-muted"
        />
      </div>
      {items.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13.5px] text-ink-secondary">
          Nothing matches “{q}”.
        </p>
      ) : (
        <div id={listId} role="listbox" aria-label="Results" className="max-h-80 overflow-auto p-2">
          {items.map((it, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard is handled on the combobox input (aria-activedescendant)
            <div
              key={it.key}
              tabIndex={-1}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(i)}
              className={cn(
                'flex cursor-pointer items-center justify-between rounded-[12px] px-3 py-2.5 text-[13.5px] text-ink',
                i === active && 'bg-surface-selected',
              )}
            >
              <span>
                <span className="mr-2 font-mono text-[10.5px] uppercase tracking-[0.065em] text-ink-muted">
                  {it.group}
                </span>
                {it.label}
              </span>
              {i === active && (
                <CornerDownLeft aria-hidden="true" className="size-4 text-action-ink" />
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center gap-4 border-t border-border bg-footer-wash px-5 py-2.5 text-[12px] text-ink-secondary">
        <span className="inline-flex items-center gap-1.5">
          <Keycap tone="wash">↑</Keycap>
          <Keycap tone="wash">↓</Keycap> move
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Keycap tone="wash">↵</Keycap> open
        </span>
      </div>
    </Modal>
  );
}
