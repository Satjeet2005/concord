import { Keycap } from '../ui/Keycap';
import { Modal } from '../ui/Overlay';

/** Static keyboard map (DESIGN.md section 8 plus the brief's additions). No API data. */
export const SHORTCUT_GROUPS: { title: string; rows: { keys: string[]; does: string }[] }[] = [
  {
    title: 'Anywhere',
    rows: [
      { keys: ['⌘/Ctrl', 'K'], does: 'Open search: screens and invoices' },
      { keys: ['/'], does: 'Open search' },
      { keys: ['?'], does: 'Show this sheet' },
      { keys: ['Esc'], does: 'Close the open dialog, popover or drawer' },
    ],
  },
  {
    title: 'Lists (Queue, Issues, search)',
    rows: [
      { keys: ['↑', '↓'], does: 'Move between rows' },
      { keys: ['J', 'K'], does: 'Next and previous row in the queue' },
      { keys: ['↵'], does: 'Open the focused row' },
    ],
  },
  {
    title: 'Decisions',
    rows: [
      { keys: ['A'], does: 'Approve the selected invoices (Queue)' },
      { keys: ['H'], does: 'Hold the selected invoices (Queue)' },
      { keys: ['R'], does: 'Reject the open invoice (Issues, Review)' },
      { keys: ['S'], does: 'Skip to the next issue (Issues)' },
      { keys: ['E'], does: 'Correct the field under the pointer (Review)' },
    ],
  },
];

export function ShortcutsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      description="Single keys are ignored while you are typing in a field"
    >
      <div className="max-h-[60vh] space-y-5 overflow-auto p-6">
        {SHORTCUT_GROUPS.map((g) => (
          <section key={g.title} aria-labelledby={`sc-${g.title}`}>
            <h3
              id={`sc-${g.title}`}
              className="mb-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted"
            >
              {g.title}
            </h3>
            <dl className="divide-y divide-row-border">
              {g.rows.map((r) => (
                <div
                  key={r.does}
                  className="flex items-center justify-between gap-4 py-2 text-[13.5px]"
                >
                  <dt className="text-ink-secondary">{r.does}</dt>
                  <dd className="flex shrink-0 gap-1 text-ink">
                    {r.keys.map((k) => (
                      <Keycap key={k} tone="wash" className="w-auto min-w-[22px] px-1.5">
                        {k}
                      </Keycap>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
