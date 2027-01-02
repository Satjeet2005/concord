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

/** The stored batch id now, for code that must not re-render on change. */
export function getCurrentBatchId(): string | null {
  try {
    return store()?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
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

const VISITOR_KEY = 'concord.visitor.v1';

function readVisitors(): Record<string, string> {
  try {
    const raw = store()?.getItem(VISITOR_KEY);
    const m = raw ? (JSON.parse(raw) as unknown) : {};
    return typeof m === 'object' && m !== null ? (m as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * The visitor token `POST /v1/batches/sample` returned, kept per batch in sessionStorage (decision
 * 0048). It is valid for that one batch for 24 h, so it is never offered for another batch.
 */
export function getVisitorToken(batchId: string): string | null {
  return readVisitors()[batchId] ?? null;
}

/** Remembers (or, with null, forgets) the batch's visitor token. Storage blocked: lasts for this page load only through the listeners' re-read, i.e. not at all, which the foreign-batch screen then explains. */
export function setVisitorToken(batchId: string, token: string | null) {
  try {
    const m = readVisitors();
    if (token) m[batchId] = token;
    else delete m[batchId];
    store()?.setItem(VISITOR_KEY, JSON.stringify(m));
  } catch {
    // Storage full or blocked.
  }
  for (const l of listeners) l();
}

export function useVisitorToken(batchId: string | null): string | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => (batchId ? getVisitorToken(batchId) : null),
    () => null,
  );
}
