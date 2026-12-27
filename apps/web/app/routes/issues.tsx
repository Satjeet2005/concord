import { RouteError } from '../components/shell/RouteError';
import { IssuesPage } from '../features/issues/IssuesPage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Issues', subtitle: 'Exceptions that need a person' };

export default function Issues() {
  return <IssuesPage />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
