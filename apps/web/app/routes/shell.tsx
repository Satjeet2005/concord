import { AppShell } from '../components/shell/AppShell';
import { RouteError } from '../components/shell/RouteError';
import { ToastProvider } from '../components/ui/Toast';
import { useCurrentBatchId, useInvoiceList } from '../data/hooks';
import { formatInr } from '../lib/money';
import { SessionProvider } from '../lib/session';

/** Feeds the rail badge and the command palette from the current batch's list. */
function ShellWithData() {
  const { batchId } = useCurrentBatchId();
  const list = useInvoiceList(batchId);
  const items = list.data?.items ?? [];
  const issues = items.filter((i) => i.status === 'exception');
  return (
    <AppShell
      issueCount={issues.length}
      issuesSubtitle={
        issues.length > 0
          ? `${issues.length} need your call · ${formatInr(issues.reduce((n, i) => n + i.amountAtRiskPaise, 0))} at risk`
          : undefined
      }
      invoices={items.map((i) => ({
        id: i.id,
        vendorName: i.vendorName,
        supplierName: i.supplierName,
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

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} standalone />;
}
