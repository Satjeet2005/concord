import { MAX_BLOB_BYTES } from '@concord/contracts';

export type BlobKind = 'pdf' | 'spans';

export interface BlobStore {
  /** Upsert by key. Throws BlobTooLargeError when `bytes` exceeds MAX_BLOB_BYTES. */
  put(key: string, bytes: Uint8Array, meta: { kind: BlobKind }): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  /** Deleting a missing key is not an error. */
  delete(key: string): Promise<void>;
}

/** Maps to HTTP 413 with problem code PAYLOAD_TOO_LARGE. */
export class BlobTooLargeError extends Error {
  readonly code = 'PAYLOAD_TOO_LARGE';
  constructor(
    readonly size: number,
    readonly max: number = MAX_BLOB_BYTES,
  ) {
    super(
      `File is ${size.toLocaleString('en-US')} bytes; the limit is ${max.toLocaleString('en-US')} bytes ` +
        `(one D1 row holds at most 2,000,000 bytes).`,
    );
    this.name = 'BlobTooLargeError';
  }
}

export function assertBlobSize(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_BLOB_BYTES) throw new BlobTooLargeError(bytes.byteLength);
}
