import { RouteError } from '../components/shell/RouteError';
import { EvalsPage } from '../features/evals/EvalsPage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Eval scoreboard', subtitle: 'Detection quality by exception code' };

export default function Evals() {
  return <EvalsPage />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
