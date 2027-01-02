import type { Env } from './env';

/**
 * The showcase batch (decision 0054): one permanent, pre-reconciled sample batch that anyone may read
 * without a token, so the demo never dead-ends when the day's sample cap is used. It is an ordinary
 * `sample` batch in `batches`; its id in the `showcase` table is what makes it the showcase. Nothing
 * writes to it, and the cleanup cron and the hold sweep skip it.
 */
export const SHOWCASE_READ_ONLY = 'The showcase is read-only.';

/** The showcase batch, or null before the creation script has run. */
export async function showcaseBatch(
  env: Pick<Env, 'DB'>,
): Promise<{ id: string; status: string | null } | null> {
  const row = await env.DB.prepare(
    'SELECT b.id AS id, b.status AS status FROM showcase s JOIN batches b ON b.id = s.batch_id ORDER BY s.created_at LIMIT 1',
  ).first<{ id: string; status: string | null }>();
  return row ?? null;
}

/** Whether this batch is the showcase: every write that names a batch or an invoice asks first. */
export async function isShowcaseBatch(
  env: Pick<Env, 'DB'>,
  batchId: string | null | undefined,
): Promise<boolean> {
  if (!batchId) return false;
  const row = await env.DB.prepare('SELECT 1 AS x FROM showcase WHERE batch_id = ?1')
    .bind(batchId)
    .first();
  return row !== null;
}

/**
 * Makes `batchId` the showcase, if there is none yet: one statement that inserts only when the table
 * is empty, so two callers at once cannot both succeed. False when a showcase already exists.
 */
export async function registerShowcase(
  env: Pick<Env, 'DB'>,
  batchId: string,
  now = Date.now(),
): Promise<boolean> {
  const r = await env.DB.prepare(
    'INSERT INTO showcase (batch_id, created_at) SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM showcase)',
  )
    .bind(batchId, now)
    .run();
  return (r.meta?.changes ?? 0) === 1;
}

/** The next 00:00 UTC after `now` (ms): when the day's sample caps reset. */
export const nextUtcMidnight = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};
