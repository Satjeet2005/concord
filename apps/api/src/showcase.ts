import type { Env } from './env';

/**
 * The showcase batch (decision 0054): one permanent, pre-reconciled sample batch (source `showcase`)
 * that anyone may read without a token, so the demo never dead-ends when the day's sample cap is used.
 * Nothing writes to it, and the cleanup cron never selects it.
 */
export const SHOWCASE_READ_ONLY = 'The showcase is read-only.';

/** The showcase batch, or null before the creation script has run. */
export async function showcaseBatch(
  env: Pick<Env, 'DB'>,
): Promise<{ id: string; status: string | null } | null> {
  const row = await env.DB.prepare(
    "SELECT id, status FROM batches WHERE source = 'showcase' ORDER BY created_at LIMIT 1",
  ).first<{ id: string; status: string | null }>();
  return row ?? null;
}

/** Whether this batch is the showcase: every write that names a batch or an invoice asks first. */
export async function isShowcaseBatch(
  env: Pick<Env, 'DB'>,
  batchId: string | null | undefined,
): Promise<boolean> {
  if (!batchId) return false;
  const row = await env.DB.prepare('SELECT source FROM batches WHERE id = ?1')
    .bind(batchId)
    .first<{ source: string | null }>();
  return row?.source === 'showcase';
}

/** The next 00:00 UTC after `now` (ms): when the day's sample caps reset. */
export const nextUtcMidnight = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};
