import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { blobs, llmRecordings } from '../db/schema';
import { layeredReplay, mapReplay, type ReplayRecord, type ReplayStore } from './replay';

/** Key prefix of the pre-loaded sample files in `blobs` (loaded by PUT /v1/samples). */
export const SAMPLE_BLOB_PREFIX = 'samples/';

/**
 * Recordings in D1 (`llm_recordings`). A document is a sample when a `blobs` row under `samples/`
 * has its sha256, so an uploaded copy of a sample PDF is replayed too, and any other upload never is.
 */
export function d1Replay(db: Db, now: () => number = Date.now): ReplayStore {
  return {
    async isSample(sha256) {
      const [row] = await db
        .select({ key: blobs.key })
        .from(blobs)
        .where(eq(blobs.sha256, sha256))
        .limit(1);
      return row?.key.startsWith(SAMPLE_BLOB_PREFIX) ?? false;
    },
    async get(key) {
      const [row] = await db
        .select({ record: llmRecordings.record })
        .from(llmRecordings)
        .where(eq(llmRecordings.key, key));
      return row ? (JSON.parse(row.record) as ReplayRecord) : undefined;
    },
    async put(key, record) {
      const values = { key, record: JSON.stringify(record), createdAt: now() };
      await db
        .insert(llmRecordings)
        .values(values)
        .onConflictDoUpdate({ target: llmRecordings.key, set: values });
    },
  };
}

/** The Worker's store: D1 first (it takes new recordings), then the recordings bundled with the code. */
export function workerReplay(
  db: Db,
  bundled: Record<string, ReplayRecord>,
  now?: () => number,
): ReplayStore {
  return layeredReplay(d1Replay(db, now), mapReplay(bundled));
}
