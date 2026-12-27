import { HEADER_FIELDS, LINE_FIELDS } from '@concord/contracts';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Overlay';
import { useSession } from '../../lib/session';
import type { CitedValue, InvoiceDetail } from '../../lib/types';

export type EditTarget = { scope: 'header'; name: string } | { scope: 'line'; lineNo: number };

const isHeader = (n: string) => (HEADER_FIELDS as readonly string[]).includes(n);

/** The printed form of a value, which is what the server's normaliser reads back. */
const printed = (v: CitedValue | undefined) => v?.raw ?? (v?.norm == null ? '' : String(v.norm));

/**
 * Corrects one field with `PATCH /v1/invoices/:id/fields/:name`. A header field is named by the
 * hovered row; a line is named by its number and the person picks the field. The server stores the
 * value as a person's correction, re-evaluates, and returns the invoice, which the page then shows.
 */
export function FieldEditor({
  detail,
  target,
  onClose,
  onSaved,
}: {
  detail: InvoiceDetail;
  target: EditTarget | null;
  onClose: () => void;
  onSaved: (d: InvoiceDetail) => void;
}) {
  const { endpoints, reportError } = useSession();
  const [lineField, setLineField] = useState<string>('quantity');
  const [draft, setDraft] = useState<{ key: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!target) return null;
  const name = target.scope === 'header' ? target.name : lineField;
  const lineNo = target.scope === 'line' ? target.lineNo : undefined;
  const current =
    target.scope === 'header'
      ? detail.header[name as keyof typeof detail.header]
      : detail.lines.find((l) => l.lineNo === target.lineNo)?.fields[name];
  const key = `${name}:${lineNo ?? 0}`;
  const value = draft?.key === key ? draft.value : printed(current);

  async function save() {
    setBusy(true);
    try {
      const next = await endpoints.fixField(detail.id, name, {
        ...(lineNo !== undefined ? { lineNo } : {}),
        value: value.trim(),
      });
      onSaved(next);
      setDraft(null);
      onClose();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Correct a field"
      description="Your value replaces the extracted one and the invoice is checked again."
    >
      <form
        className="space-y-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) void save();
        }}
      >
        {target.scope === 'line' && (
          <label className="block text-[13px] text-ink-secondary">
            Field on line {target.lineNo}
            <select
              value={lineField}
              onChange={(e) => setLineField(e.target.value)}
              className="mt-1 h-10 w-full rounded-[12px] border border-row-border bg-surface px-3 text-[14px] text-ink"
            >
              {LINE_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-[13px] text-ink-secondary">
          {isHeader(name) ? name : `${name} (line ${lineNo})`}
          <input
            // biome-ignore lint/a11y/noAutofocus: the dialog exists to type into this field
            autoFocus
            value={value}
            maxLength={200}
            onChange={(e) => setDraft({ key, value: e.target.value })}
            className="mt-1 h-11 w-full rounded-[12px] border border-row-border bg-surface px-3 text-[14px] text-ink"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="cta" disabled={busy || value.trim() === ''}>
            Save correction
          </Button>
        </div>
      </form>
    </Modal>
  );
}
