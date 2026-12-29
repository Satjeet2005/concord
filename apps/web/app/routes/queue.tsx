import { RouteError } from '../components/shell/RouteError';
import { BatchGate } from '../features/batch/ForeignBatch';
import { QueuePage } from '../features/queue/QueuePage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Invoice queue', subtitle: 'Everything in the current batch' };

export default function Queue() {
  return (
    <BatchGate>
      <QueuePage />
    </BatchGate>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
