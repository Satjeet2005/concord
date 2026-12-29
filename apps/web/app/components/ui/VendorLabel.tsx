import type { InvoiceListItem } from '../../lib/types';

type Named = Pick<InvoiceListItem, 'vendorName' | 'supplierName'>;

/** Master name when the vendor matched, else the name as printed on the invoice, else null. */
export function vendorText(i: Named): string | null {
  return i.vendorName ?? i.supplierName ?? null;
}

/** True when the invoice names a supplier that is not in the vendor master. */
export function notInMaster(i: Named): boolean {
  return i.vendorName === null;
}

/**
 * The vendor as a list shows it: the master name, or the printed name with a small "not in vendor
 * master" marker, or "Unknown vendor" when nothing was read.
 */
export function VendorLabel({ item, className }: { item: Named; className?: string }) {
  const name = vendorText(item);
  return (
    <span className={className ?? 'flex min-w-0 items-baseline gap-2'}>
      <span className="truncate">{name ?? 'Unknown vendor'}</span>
      {notInMaster(item) && name !== null && (
        <span className="shrink-0 rounded-full bg-variance-wash px-1.5 py-px text-[10.5px] font-normal text-variance-ink">
          not in vendor master
        </span>
      )}
    </span>
  );
}
