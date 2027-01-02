import { eq, inArray, isNull, notInArray, or, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { batches, invoices } from '../db/schema';

/**
 * Isolation of sample batches (decision 0043); the showcase batch is one too (decision 0054). A sample batch is its own scope: duplicate checks,
 * running PO quantities, the agent's "earlier invoices" and the hold sweep see only invoices of the
 * same sample batch, and real uploads never see a sample invoice. Real batches share one scope.
 */
export async function isSampleBatch(db: Db, batchId: string | null | undefined): Promise<boolean> {
  if (!batchId) return false;
  const [b] = await db
    .select({ source: batches.source })
    .from(batches)
    .where(eq(batches.id, batchId));
  return b?.source === 'sample' || b?.source === 'showcase';
}

/** The `invoices` rows that share a scope with `batchId` (a sample batch alone, or every real one). */
export function sameScope(db: Db, sampleBatchId: string | null): SQL {
  if (sampleBatchId) return eq(invoices.batchId, sampleBatchId);
  const samples = db
    .select({ id: batches.id })
    .from(batches)
    .where(inArray(batches.source, ['sample', 'showcase']));
  return or(isNull(invoices.batchId), notInArray(invoices.batchId, samples)) as SQL;
}

/** A match group's key, with the sample batch appended so a sample group never mixes with a real one. */
export const scopedKey = (key: string, sampleBatchId: string | null): string =>
  sampleBatchId ? `${key}~${sampleBatchId}` : key;

export function parseKey(key: string): { base: string; sampleBatchId: string | null } {
  const i = key.indexOf('~');
  return i < 0
    ? { base: key, sampleBatchId: null }
    : { base: key.slice(0, i), sampleBatchId: key.slice(i + 1) };
}
