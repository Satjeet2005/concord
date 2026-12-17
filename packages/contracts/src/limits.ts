/** D1 allows at most 2,000,000 bytes in one string, BLOB or row (Workers Free and Paid). */
export const D1_MAX_ROW_BYTES = 2_000_000;

/**
 * Largest file or span document we store as one D1 BLOB row. The rest of the row (key, kind, size,
 * hash, timestamp) and encoding overhead need headroom, so this sits 100,000 bytes below the row limit.
 * It is also the upload limit for `PUT /v1/batches/:id/files` (decision 0008).
 */
export const MAX_BLOB_BYTES = 1_900_000;

export const MAX_FILES_PER_BATCH = 50;
