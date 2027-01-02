import { Hono } from 'hono';
import spec from '../openapi.json';
import type { Env } from './env';
import { ImportTooLargeError } from './masters/import';
import { problem } from './problem';
import { askRoutes } from './routes/ask';
import { batchRoutes } from './routes/batches';
import { documentRoutes } from './routes/documents';
import { evalRunRoutes } from './routes/eval-runs';
import { grnRoutes } from './routes/grns';
import { invoiceRoutes } from './routes/invoices';
import { masters } from './routes/masters';
import { metricsRoutes } from './routes/metrics';
import { policy } from './routes/policy';
import { samples } from './routes/samples';
import { showcaseRoutes } from './routes/showcase';
import { BlobTooLargeError } from './storage';

const base = new Hono<{ Bindings: Env }>();

// Liveness only for now. Binding checks (D1, KV, Vectorize) arrive with T-15.
// Registrations are chained so `AppType` carries every route for the typed `hc` client.
export const app = base
  .get('/v1/health', (c) => c.json({ status: 'ok' }))
  .get('/v1/openapi.json', (c) => c.json(spec))
  .route('/v1/masters', masters)
  .route('/v1/batches', batchRoutes)
  .route('/v1/invoices', invoiceRoutes)
  .route('/v1/documents', documentRoutes)
  .route('/v1/grns', grnRoutes)
  .route('/v1/metrics', metricsRoutes)
  .route('/v1/eval-runs', evalRunRoutes)
  .route('/v1/ask', askRoutes)
  .route('/v1/samples', samples)
  .route('/v1/policy', policy)
  .route('/v1/showcase', showcaseRoutes);
export type AppType = typeof app;

// One error shape for the whole API: RFC 9457 problem+json with a stable `code`.
app.onError((err, c) => {
  if (err instanceof BlobTooLargeError || err instanceof ImportTooLargeError) {
    return problem(c, 413, 'PAYLOAD_TOO_LARGE', err.message);
  }
  const text = err instanceof Error ? `${err.message} ${String(err.cause ?? '')}` : '';
  if (/FOREIGN KEY|UNIQUE constraint/i.test(text)) {
    return problem(
      c,
      409,
      'INVALID_STATE',
      'A row refers to a parent that does not exist, or clashes with an existing row.',
    );
  }
  // The message and its cause: a failed D1 query reports only the SQL text and the bound ids.
  console.error(
    'unhandled error',
    err instanceof Error ? err.message.slice(0, 300) : 'unknown',
    err instanceof Error && err.cause ? String(err.cause).slice(0, 300) : '',
  );
  return problem(c, 500, 'INTERNAL', 'Something went wrong.');
});
