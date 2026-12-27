import { AppShell } from '../components/shell/AppShell';
import { ToastProvider } from '../components/ui/Toast';
import { useCurrentBatchId, useInvoiceList } from '../data/hooks';
import { SessionProvider } from '../lib/session';

/** Feeds the rail badge and the command palette from the current batch's list. */
function ShellWithData() {
  const { batchId } = useCurrentBatchId();
  const list = useInvoiceList(batchId);
  const items = list.data?.items ?? [];
  return (
    <AppShell
      issueCount={items.filter((i) => i.status === 'exception').length}
      invoices={items.map((i) => ({
        id: i.id,
        vendorName: i.vendorName,
        invoiceNumber: i.invoiceNumber,
      }))}
    />
  );
}

export default function Shell() {
  return (
    <ToastProvider>
      <SessionProvider>
        <ShellWithData />
      </SessionProvider>
    </ToastProvider>
  );
}
