import { and, count, eq, gte, lt } from 'drizzle-orm';
import { makeDb } from './db/client';
import { detId } from './db/ids';
import { batches, blobs, documents } from './db/schema';
import type { Env } from './env';

/** Key prefix of the pre-loaded sample files in `blobs` (loaded by PUT /v1/samples). */
export const SAMPLE_PREFIX = 'samples/';
/** The first key after every `samples/...` key ('0' follows '/'). */
export const SAMPLE_PREFIX_END = 'samples0';

/** The sample files, by key. A range, not LIKE: LIKE scans the whole table (every PDF and spans row), a range uses the key. */
const sampleRows = (env: Pick<Env, 'DB'>) =>
  makeDb(env.DB)
    .select({ key: blobs.key, sha256: blobs.sha256 })
    .from(blobs)
    .where(and(gte(blobs.key, SAMPLE_PREFIX), lt(blobs.key, SAMPLE_PREFIX_END)))
    .orderBy(blobs.key);

/** Whether any sample file is loaded: the one read the request needs before it answers. */
export async function samplesLoaded(env: Pick<Env, 'DB'>): Promise<boolean> {
  return (await sampleRows(env).limit(1)).length > 0;
}

/**
 * Gives a sample batch its documents: one row per sample file, pointing at the pre-loaded blob (no
 * copy). Equal files collapse on sha256. Ids are deterministic and inserts ignore conflicts, so a
 * retry after a partial run ends in the same rows. Returns the batch's document count, which it
 * also writes to `batches.doc_count`.
 */
export async function createSampleDocuments(
  env: Pick<Env, 'DB'>,
  batchId: string,
  now = Date.now(),
): Promise<number> {
  const db = makeDb(env.DB);
  const samples = await sampleRows(env);
  const rows = await Promise.all(
    samples.map(async (s) => ({
      id: await detId('doc', batchId, s.sha256 ?? s.key),
      batchId,
      filename: s.key.slice(SAMPLE_PREFIX.length).replaceAll('/', '__'),
      sha256: s.sha256,
      kind: null,
      blobKey: s.key,
      createdAt: now,
    })),
  );
  for (let i = 0; i < rows.length; i += 10) {
    await db
      .insert(documents)
      .values(rows.slice(i, i + 10))
      .onConflictDoNothing();
  }
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(documents)
    .where(eq(documents.batchId, batchId));
  await db.update(batches).set({ docCount: n }).where(eq(batches.id, batchId));
  return n;
}

/** A batch that could not be started ends `failed`, so a visitor sees that and not an empty Live. */
export async function failSampleBatch(env: Pick<Env, 'DB'>, batchId: string): Promise<void> {
  await makeDb(env.DB)
    .update(batches)
    .set({ status: 'failed', completedAt: Date.now() })
    .where(and(eq(batches.id, batchId), eq(batches.status, 'processing')));
}
