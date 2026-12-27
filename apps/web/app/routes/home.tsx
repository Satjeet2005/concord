import { redirect } from 'react-router';
import { RouteError } from '../components/shell/RouteError';

// The invoice queue is the landing screen (DESIGN.md section 6, screen 3).
export function clientLoader() {
  return redirect('/queue');
}

export default function Home() {
  return null;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} />;
}
