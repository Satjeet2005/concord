import { formatInr } from '../../lib/money';

/**
 * PO price to invoice price, undated (G7). Two bars on one baseline: the PO price solid, the invoice
 * price hatched amber when above. Heights are proportional; labels print exact paise.
 */
export function HatchedStepChart({
  poPaise,
  invoicePaise,
  poLabel = 'PO price',
  invoiceLabel = 'Invoice price',
}: {
  poPaise: number;
  invoicePaise: number;
  poLabel?: string;
  invoiceLabel?: string;
}) {
  const max = Math.max(poPaise, invoicePaise, 1);
  const h = (v: number) => `${Math.max(8, (v / max) * 100)}%`;
  const over = invoicePaise > poPaise;
  return (
    <figure
      aria-label={`${poLabel} ${formatInr(poPaise)}, ${invoiceLabel} ${formatInr(invoicePaise)}`}
      className="m-0"
    >
      <div className="flex h-36 items-end gap-3 border-b border-waffle-held-live">
        <div className="flex h-full flex-1 flex-col justify-end">
          <p className="mb-1 text-[12.5px] text-ink-secondary tabular-nums">{formatInr(poPaise)}</p>
          <div
            className="rounded-t-[6px] border-t-2 border-proven bg-proven-block"
            style={{ height: h(poPaise) }}
          />
        </div>
        <div className="flex h-full flex-1 flex-col justify-end">
          <p className="mb-1 text-[12.5px] font-medium text-ink tabular-nums">
            {formatInr(invoicePaise)}
          </p>
          <div
            className={`rounded-t-[6px] border-t-2 ${over ? 'border-variance bg-hatch-amber' : 'border-proven bg-hatch-emerald'}`}
            style={{ height: h(invoicePaise) }}
          />
        </div>
      </div>
      <figcaption className="mt-2 flex gap-3 text-[12px] text-ink-muted">
        <span className="flex-1">{poLabel}</span>
        <span className="flex-1">{invoiceLabel}</span>
      </figcaption>
    </figure>
  );
}
