import { TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { isRouteErrorResponse, Link } from 'react-router';
import { reloadOnceForChunkError } from '../../lib/chunkReload';
import { Button } from '../ui/Button';

/** What went wrong, for the Details disclosure. A route error response carries a status, a thrown value a message. */
export function describeError(error: unknown): string {
  if (isRouteErrorResponse(error)) return `${error.status} ${error.statusText}`.trim();
  if (error instanceof Error) return error.message || error.name;
  return typeof error === 'string' ? error : 'Unknown error';
}

/**
 * The fallback for a route that threw while rendering. It renders inside the shell's outlet, so the
 * rail and header stay: a short message, Retry (reloads the page, which refetches everything from the
 * API) and a way back to the queue. The technical message is behind a disclosure for a bug report.
 */
export function RouteError({
  error,
  standalone = false,
}: {
  error: unknown;
  standalone?: boolean;
}) {
  const detail = describeError(error);
  // A lazy route chunk that 404s after a deploy: reload once (guarded), otherwise fall through to the message.
  useEffect(() => {
    reloadOnceForChunkError(error);
  }, [error]);
  return (
    <div
      role="alert"
      className={
        standalone
          ? 'mx-auto mt-[12vh] flex max-w-md flex-col items-center gap-3 px-6 text-center'
          : 'mx-auto flex max-w-md flex-col items-center gap-3 rounded-card bg-surface px-8 py-12 text-center shadow-card'
      }
    >
      <span className="flex size-12 items-center justify-center rounded-[16px] bg-variance-wash text-variance-ink">
        <TriangleAlert aria-hidden="true" className="size-5" strokeWidth={1.5} />
      </span>
      <h2 className="text-[20px] font-medium tracking-[-0.02em] text-ink">
        This screen hit a problem
      </h2>
      <p className="text-[13.5px] text-ink-secondary">
        Your decisions are saved on the server. Try again, or go back to the queue.
      </p>
      <div className="mt-1 flex items-center gap-2">
        <Button variant="cta" onClick={() => window.location.reload()}>
          Retry
        </Button>
        <Link
          to="/queue"
          reloadDocument={standalone}
          className="inline-flex h-11 items-center rounded-full border border-card-border px-5 text-[13.5px] font-medium text-ink"
        >
          Back to queue
        </Link>
      </div>
      <details className="mt-2 text-left text-[12px] text-ink-muted">
        <summary className="cursor-pointer text-center">Details</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words font-mono">{detail}</pre>
      </details>
    </div>
  );
}
