import { RouteError } from '../components/shell/RouteError';
import { ToastProvider } from '../components/ui/Toast';
import { LandingPage } from '../features/landing/LandingPage';
import { SessionProvider } from '../lib/session';

export const handle = { title: 'Concord' };

// Outside the app shell: no rail, no header, its own session for the sample-batch call.
export default function Landing() {
  return (
    <ToastProvider>
      <SessionProvider>
        <LandingPage />
      </SessionProvider>
    </ToastProvider>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  return <RouteError error={error} standalone />;
}
