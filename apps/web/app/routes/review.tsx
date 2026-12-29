import { RouteError } from '../components/shell/RouteError';
import { ReviewPage } from '../features/review/ReviewPage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Invoice review', subtitle: 'Evidence and decision', slot: true };

export default function Review() {
  return <ReviewPage />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
