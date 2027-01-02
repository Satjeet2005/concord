import { Hono, type MiddlewareHandler } from 'hono';
import { requireCiToken, type UserVars } from '../auth';
import { makeDb } from '../db/client';
import { detId } from '../db/ids';
import { batches } from '../db/schema';
import { publicIpLimit, takeDailySample } from '../limits';
import { problem } from '../problem';
import { samplesLoaded } from '../sample-batch';
import { nextUtcMidnight, registerShowcase, SHOWCASE_READ_ONLY, showcaseBatch } from '../showcase';
import { batchRoutes, startInBackground } from './batches';
import { documentRoutes } from './documents';
import { invoiceRoutes } from './invoices';
import { metricsRoutes } from './metrics';

export const SHOWCASE_PREFIX = '/v1/showcase';
const PREFIX = SHOWCASE_PREFIX;
/** What a reader may fetch, relative to `/v1/showcase`: the same GET routes a visitor has for a batch of their own. */
export const SHOWCASE_READABLE = [
  /^\/batches\/[^/]+$/,
  /^\/batches\/[^/]+\/invoices$/,
  /^\/invoices\/[^/]+$/,
  /^\/documents\/[^/]+\/pdf$/,
  /^\/metrics\/summary$/,
];

/**
 * Everything under `/v1/showcase/...` except the two root routes. It has no token: the person is a
 * reader bound to the one showcase batch, set here and nowhere else (a request cannot set it), so the
 * batch, invoice, document and metrics handlers answer for that batch only and 404 for any other id.
 * Only GET and only those routes: a write, an Ask, or any other route is refused.
 */
const readers: MiddlewareHandler<UserVars> = async (c, next) => {
  const rest = new URL(c.req.url).pathname.slice(PREFIX.length) || '/';
  if (c.req.method !== 'GET') return problem(c, 403, 'FORBIDDEN_ROLE', SHOWCASE_READ_ONLY);
  if (!SHOWCASE_READABLE.some((r) => r.test(rest))) {
    return problem(c, 404, 'NOT_FOUND', 'That route is not part of the showcase.');
  }
  const showcase = await showcaseBatch(c.env);
  if (!showcase) return problem(c, 404, 'NOT_FOUND', 'There is no showcase batch yet.');
  c.set('user', { userId: 'showcase', role: 'clerk', batchId: showcase.id, showcase: true });
  return next();
};

const reads = new Hono<UserVars>()
  .use('*', publicIpLimit as unknown as MiddlewareHandler<UserVars>)
  .use('*', readers)
  .route('/batches', batchRoutes)
  .route('/invoices', invoiceRoutes)
  .route('/documents', documentRoutes)
  .route('/metrics', metricsRoutes);

export const showcaseRoutes = new Hono<UserVars>()
  // Public: which batch is the showcase, and whether it has finished.
  .get('/', publicIpLimit as unknown as MiddlewareHandler<UserVars>, async (c) => {
    const showcase = await showcaseBatch(c.env);
    if (!showcase) return problem(c, 404, 'NOT_FOUND', 'There is no showcase batch yet.');
    return c.json({ batchId: showcase.id, status: showcase.status ?? 'processing' });
  })

  // The one-time creation, by the CI token and from the internal daily budget (never a public slot).
  // There is at most one showcase: a second call answers 409 with the existing batch id.
  .post('/', requireCiToken as unknown as MiddlewareHandler<UserVars>, async (c) => {
    const existing = await showcaseBatch(c.env);
    if (existing) {
      return problem(c, 409, 'INVALID_STATE', 'The showcase batch already exists.', {
        batchId: existing.id,
      });
    }
    if (!(await samplesLoaded(c.env))) {
      return problem(c, 409, 'INVALID_STATE', 'The sample files are not loaded on this server.');
    }
    const now = Date.now();
    if (!(await takeDailySample(c.env, { internal: true, now }))) {
      const resetsAt = nextUtcMidnight(now);
      return problem(
        c,
        429,
        'RATE_LIMITED',
        "Today's internal sample budget is used up; try again after 00:00 UTC.",
        { scope: 'internal-daily', resetsAt: new Date(resetsAt).toISOString() },
        { 'retry-after': String(Math.max(1, Math.ceil((resetsAt - now) / 1000))) },
      );
    }
    const batchId = await detId('bat', crypto.randomUUID());
    // An ordinary sample batch; the row in `showcase` is what makes it the showcase.
    await makeDb(c.env.DB).insert(batches).values({
      id: batchId,
      name: 'Showcase batch',
      source: 'sample',
      status: 'processing',
      workflowId: batchId,
      docCount: 0,
      createdAt: now,
    });
    if (!(await registerShowcase(c.env, batchId, now))) {
      // Another call registered one between the check above and here: this batch is an orphan sample
      // that the cleanup removes, and the answer is the same 409.
      const other = await showcaseBatch(c.env);
      return problem(c, 409, 'INVALID_STATE', 'The showcase batch already exists.', {
        batchId: other?.id,
      });
    }
    await startInBackground(c, batchId);
    return c.json({ batchId }, 202);
  })

  .route('/', reads);
