import { useEffect } from 'react';
import { Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router';
import type { Route } from './+types/root';
import { RouteError } from './components/shell/RouteError';
import { reloadOnceForChunkError } from './lib/chunkReload';
import './styles/app.css';

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Concord</title>
        <link rel="icon" href="data:," />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  // Vite fires this when a lazy chunk or its CSS fails to preload (deploy skew).
  useEffect(() => {
    const on = (e: Event) => {
      const detail = (e as Event & { payload?: unknown }).payload;
      if (
        reloadOnceForChunkError(detail ?? new Error('Failed to fetch dynamically imported module'))
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener('vite:preloadError', on);
    return () => window.removeEventListener('vite:preloadError', on);
  }, []);
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return (
    <main className="min-h-screen bg-canvas">
      <RouteError error={error} standalone />
    </main>
  );
}
