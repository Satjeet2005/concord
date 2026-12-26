import { useSyncExternalStore } from 'react';

const KEY = 'concord.batchId';
const listeners = new Set<() => void>();
const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);

/** The batch the screens show. Drop (U-04) sets it after creating or sampling a batch. */
export function setCurrentBatchId(id: string | null) {
  try {
    if (id) store()?.setItem(KEY, id);
    else store()?.removeItem(KEY);
  } catch {
    // Storage blocked: the id lasts for this page load only through the listeners.
  }
  for (const l of listeners) l();
}

export function useStoredBatchId(): string | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => store()?.getItem(KEY) ?? null,
    () => null,
  );
}
