import type { InvoiceDetail, InvoiceListItem } from './types';

const text = (c: InvoiceDetail['header'][string] | undefined): string | null =>
  c?.norm === null || c?.norm === undefined ? (c?.raw ?? null) : String(c.norm);

/**
 * A list-row view of one invoice detail, so a screen that opened an invoice directly (a link, a
 * reload, a duplicate's original in another batch) does not need the batch list. Same fields the
 * list endpoint returns; `updatedAt` is not in the detail and nothing here reads it.
 */
export function itemOf(d: InvoiceDetail): InvoiceListItem {
  const date = text(d.header.invoiceDate);
  return {
    id: d.id,
    docId: d.docId,
    filename: d.filename ?? d.id,
    invoiceNumber: d.header.invoiceNumber?.raw ?? text(d.header.invoiceNumber),
    vendorName: d.vendor?.name ?? null,
    supplierName: d.header.supplierName?.raw ?? text(d.header.supplierName),
    invoiceDate: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    totalPaise: d.totalPaise,
    status: d.status,
    amountAtRiskPaise: d.amountAtRiskPaise,
    exceptionCodes: [...new Set(d.exceptions.map((e) => e.code))],
    requiredRole: d.requiredRole,
    updatedAt: 0,
    autoApproved: d.decisions.some(
      (x) => x.action === 'approve' && x.actorName === 'system:policy',
    ),
  };
}
