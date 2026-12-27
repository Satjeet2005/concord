import { RouteError } from '../components/shell/RouteError';
import { DropPage } from '../features/drop/DropPage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Drop zone', subtitle: 'Ingest PO, GRN and tax invoice PDFs' };

export default function Drop() {
  return <DropPage />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
