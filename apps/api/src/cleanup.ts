import type { Env } from './env';

/** A sample batch lives 24 hours (decision 0043). */
export const SAMPLE_TTL_MS = 24 * 60 * 60 * 1000;
/** Per-minute budget rows are read for one minute only; a day is plenty. */
const RPM_ROW_TTL_MS = 24 * 60 * 60 * 1000;

/** Sample batches past their 24 hours, except the showcase, which is kept for good (decision 0054). */
const DUE = "source = 'sample' AND created_at < ?1 AND id NOT IN (SELECT batch_id FROM showcase)";
const IDS = `SELECT id FROM batches WHERE ${DUE}`;
const INVOICES = `SELECT id FROM invoices WHERE batch_id IN (${IDS})`;

/**
 * The daily cron: deletes sample batches older than 24 hours with everything they wrote, and the
 * per-minute budget rows older than a day. The sample PDFs themselves are not touched (the batch only
 * pointed at them), nor the recordings. Real batches are never selected. Idempotent: a second run
 * finds nothing.
 */
export async function cleanupSamples(
  env: Pick<Env, 'DB'>,
  now: number = Date.now(),
): Promise<{ batches: number; invoices: number }> {
  const cutoff = now - SAMPLE_TTL_MS;
  const db = env.DB;
  const count = async (sql: string) =>
    (await db.prepare(sql).bind(cutoff).first<{ n: number }>())?.n ?? 0;
  const batches = await count(`SELECT COUNT(*) AS n FROM batches WHERE id IN (${IDS})`);
  const invoices = await count(`SELECT COUNT(*) AS n FROM invoices WHERE id IN (${INVOICES})`);
  if (batches > 0) {
    // Children first. Each statement is bound to the same cutoff.
    const stmts = [
      `DELETE FROM line_matches WHERE invoice_line_id IN (SELECT id FROM invoice_lines WHERE invoice_id IN (${INVOICES}))`,
      `DELETE FROM corrections WHERE invoice_id IN (${INVOICES})`,
      `DELETE FROM decisions WHERE invoice_id IN (${INVOICES})`,
      `DELETE FROM exceptions WHERE invoice_id IN (${INVOICES})`,
      `DELETE FROM field_extractions WHERE invoice_id IN (${INVOICES})`,
      `DELETE FROM invoice_failures WHERE invoice_id IN (${INVOICES})`,
      `DELETE FROM invoice_lines WHERE invoice_id IN (${INVOICES})`,
      `DELETE FROM llm_calls WHERE batch_id IN (${IDS})`,
      `DELETE FROM request_counters WHERE scope = 'batch:gemini' AND bucket IN (${IDS})`,
      `DELETE FROM invoices WHERE batch_id IN (${IDS})`,
      `DELETE FROM documents WHERE batch_id IN (${IDS})`,
      `DELETE FROM batches WHERE ${DUE}`,
    ];
    await db.batch(stmts.map((s) => db.prepare(s).bind(cutoff)));
  }
  await db
    .prepare("DELETE FROM request_counters WHERE scope LIKE 'rpm:%' AND updated_at < ?1")
    .bind(now - RPM_ROW_TTL_MS)
    .run();
  return { batches, invoices };
}
