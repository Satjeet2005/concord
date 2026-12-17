import { Hono } from 'hono';
import type { Env } from './env';
import { ImportTooLargeError } from './masters/import';
import { masters } from './routes/masters';
import { BlobTooLargeError } from './storage';

export const app = new Hono<{ Bindings: Env }>();

// Liveness only for now. Binding checks (D1, KV, Vectorize) arrive with T-15.
app.get('/v1/health', (c) => c.json({ status: 'ok' }));
app.route('/v1/masters', masters);

// One error shape for the whole API: { error: { code, message } }.
app.onError((err, c) => {
  if (err instanceof BlobTooLargeError || err instanceof ImportTooLargeError) {
    return c.json({ error: { code: err.code, message: err.message } }, 413);
  }
  const text = err instanceof Error ? `${err.message} ${String(err.cause ?? '')}` : '';
  if (/FOREIGN KEY|UNIQUE constraint/i.test(text)) {
    return c.json(
      {
        error: {
          code: 'CONFLICT',
          message: 'A row refers to a parent that does not exist, or clashes with an existing row.',
        },
      },
      409,
    );
  }
  console.error('unhandled error', err instanceof Error ? err.message : 'unknown');
  return c.json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } }, 500);
});
