import { Hono } from 'hono';

export const app = new Hono();

// Liveness only for now. Binding checks (D1, R2, KV, Vectorize) arrive with T-02.
app.get('/v1/health', (c) => c.json({ status: 'ok' }));
