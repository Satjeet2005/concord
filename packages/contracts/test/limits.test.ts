import { describe, expect, it } from 'vitest';
import { D1_MAX_ROW_BYTES, MAX_BLOB_BYTES, MAX_FILES_PER_BATCH } from '../src/index';

describe('storage limits', () => {
  it('keeps blobs under the D1 row limit with headroom for the key and metadata', () => {
    expect(D1_MAX_ROW_BYTES).toBe(2_000_000);
    expect(MAX_BLOB_BYTES).toBe(1_900_000);
    expect(D1_MAX_ROW_BYTES - MAX_BLOB_BYTES).toBeGreaterThanOrEqual(65_536);
  });

  it('allows 50 files per batch', () => {
    expect(MAX_FILES_PER_BATCH).toBe(50);
  });
});
