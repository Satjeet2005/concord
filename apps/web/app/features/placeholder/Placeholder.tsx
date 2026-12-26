import type { LucideIcon } from 'lucide-react';
import { PageHeader } from '../../components/shell/PageHeader';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';

/** Stands in for a screen whose ticket has not started. The data layer behind it already exists. */
export function Placeholder({
  title,
  subtitle,
  icon,
  ticket,
}: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  ticket: string;
}) {
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <Card>
        <EmptyState icon={icon} title={`${title} is built in ${ticket}`}>
          Waiting for the API freeze at T-24 so this screen is built against the final contract.
        </EmptyState>
      </Card>
    </>
  );
}
