import { RouteError } from '../components/shell/RouteError';
import { BatchGate } from '../features/batch/ForeignBatch';
import { LivePage } from '../features/live/LivePage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Live reconciliation', subtitle: 'Step-by-step trace of the batch' };

export default function Live() {
  return (
    <BatchGate>
      <LivePage />
    </BatchGate>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
