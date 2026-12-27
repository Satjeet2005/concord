import { MAX_BLOB_BYTES, MAX_FILES_PER_BATCH } from '@concord/contracts';
import { useCallback, useRef, useState } from 'react';
import { ApiError, describeApiError } from '../../lib/http';
import { useSession } from '../../lib/session';

export type UploadItem = {
  id: number;
  file: File;
  status: 'queued' | 'uploading' | 'done' | 'failed';
  /** 0..1 while uploading. */
  progress: number;
  deduped?: boolean;
  error?: string;
  /** The server's code, so the row can say "too large" and not retry what cannot succeed. */
  code?: string;
};

const PARALLEL = 3;
let nextId = 1;

/**
 * Uploads PDFs into one batch: creates the batch with the first file, sends up to three at once,
 * reports per-file progress, and keeps a failed file (413 and the rest) in the list with its reason.
 * Nothing is started: `batchId` and `uploaded` tell the page when "Start run" is possible.
 */
export function useUploads() {
  const { endpoints, role } = useSession();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const batch = useRef<Promise<string> | null>(null);
  const running = useRef(0);
  const queue = useRef<number[]>([]);
  const files = useRef(new Map<number, File>());

  const patch = useCallback(
    (id: number, p: Partial<UploadItem>) =>
      setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x))),
    [],
  );

  const ensureBatch = useCallback(() => {
    batch.current ??= endpoints.createBatch().then(
      (r) => {
        setBatchId(r.batchId);
        return r.batchId;
      },
      (e) => {
        batch.current = null; // a failed create can be retried by the next file
        throw e;
      },
    );
    return batch.current;
  }, [endpoints]);

  const pump = useCallback(() => {
    while (running.current < PARALLEL && queue.current.length > 0) {
      const id = queue.current.shift() as number;
      const file = files.current.get(id);
      if (!file) continue;
      running.current++;
      patch(id, { status: 'uploading', progress: 0 });
      ensureBatch()
        .then((b) => endpoints.uploadFile(b, file, (p) => patch(id, { progress: p })))
        .then((r) => patch(id, { status: 'done', progress: 1, deduped: r.deduped }))
        .catch((e: unknown) =>
          patch(id, {
            status: 'failed',
            error:
              e instanceof ApiError && e.code === 'PAYLOAD_TOO_LARGE'
                ? `Over the ${(MAX_BLOB_BYTES / 1_000_000).toFixed(1)} MB limit; not uploaded.`
                : describeApiError(e, role),
            ...(e instanceof ApiError ? { code: e.code } : {}),
          }),
        )
        .finally(() => {
          running.current--;
          pump();
        });
    }
  }, [endpoints, ensureBatch, patch, role]);

  const add = useCallback(
    (picked: File[]) => {
      const pdfs = picked.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      const rows: UploadItem[] = [];
      let room = MAX_FILES_PER_BATCH - items.filter((i) => i.status !== 'failed').length;
      for (const f of picked) {
        const id = nextId++;
        if (!pdfs.includes(f)) {
          rows.push({
            id,
            file: f,
            status: 'failed',
            progress: 0,
            error: 'Not a PDF.',
            code: 'VALIDATION_FAILED',
          });
        } else if (room <= 0) {
          rows.push({
            id,
            file: f,
            status: 'failed',
            progress: 0,
            error: `A batch holds at most ${MAX_FILES_PER_BATCH} files.`,
            code: 'INVALID_STATE',
          });
        } else {
          room--;
          files.current.set(id, f);
          queue.current.push(id);
          rows.push({ id, file: f, status: 'queued', progress: 0 });
        }
      }
      setItems((xs) => [...xs, ...rows]);
      pump();
    },
    [items, pump],
  );

  const retry = useCallback(
    (id: number) => {
      if (!files.current.has(id)) return;
      patch(id, { status: 'queued', progress: 0 });
      queue.current.push(id);
      pump();
    },
    [patch, pump],
  );
  const remove = useCallback((id: number) => {
    files.current.delete(id);
    setItems((xs) => xs.filter((x) => x.id !== id));
  }, []);

  return {
    items,
    batchId,
    add,
    retry,
    remove,
    uploaded: items.filter((i) => i.status === 'done').length,
    busy: items.some((i) => i.status === 'queued' || i.status === 'uploading'),
  };
}
