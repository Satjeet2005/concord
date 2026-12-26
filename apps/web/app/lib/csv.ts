import type { InvoiceListItem } from './types';

const cell = (v: string | number | null): string => {
  const s = v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** CSV of the queue, integers as stored (paise), so nothing is rounded on the way out. */
export function queueCsv(items: InvoiceListItem[]): string {
  const head = [
    'invoice_number',
    'vendor',
    'invoice_date',
    'total_paise',
    'amount_at_risk_paise',
    'status',
    'exception_codes',
    'required_role',
  ];
  const rows = items.map((i) =>
    [
      i.invoiceNumber,
      i.vendorName,
      i.invoiceDate,
      i.totalPaise,
      i.amountAtRiskPaise,
      i.status,
      i.exceptionCodes.join(' '),
      i.requiredRole,
    ]
      .map(cell)
      .join(','),
  );
  return `${[head.join(','), ...rows].join('\n')}\n`;
}

export function downloadText(filename: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
