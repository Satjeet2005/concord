import { RouteError } from '../components/shell/RouteError';
import { ImpactPage } from '../features/impact/ImpactPage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Impact', subtitle: 'Metrics from the ledger' };

export default function Impact() {
  return <ImpactPage />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
