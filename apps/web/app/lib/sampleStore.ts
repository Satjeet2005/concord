import { setCurrentBatchId, setVisitorToken } from './batch';
import { ApiError } from './http';

/**
 * The one in-flight "start a sample batch" request, kept outside every component. A click navigates to
 * Live at once and starts the POST here, so leaving or unmounting the clicked page neither cancels it
 * nor loses its result. Live reads this state: pending, failed with a message, or done (the batch id
 * and its visitor token are already stored). Nothing here simulates progress.
 */
export type SampleState =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'done'; batchId: string }
  | { status: 'error'; message: string };

export const SAMPLE_FAILED = "Couldn't start the sample batch";

const IDLE: SampleState = { status: 'idle' };
let state: SampleState = IDLE;
let current: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: SampleState) {
  state = next;
  for (const l of listeners) l();
}

/** The sentence Live shows when the start fails: the server's own, else a plain fallback. */
function messageOf(e: unknown): string {
  return e instanceof ApiError && e.code !== 'INTERNAL' && e.message ? e.message : SAMPLE_FAILED;
}

export const getSampleState = (): SampleState => state;

/**
 * Starts the POST, or returns the one already running: a second click while it is pending does
 * nothing, so there is never more than one request. The returned promise never rejects.
 */
export function startSample(
  run: () => Promise<{ batchId: string; visitorToken: string }>,
): Promise<void> {
  if (current) return current;
  set({ status: 'pending' });
  let p: Promise<{ batchId: string; visitorToken: string }>;
  try {
    p = run();
  } catch (e) {
    p = Promise.reject(e);
  }
  current = p
    .then(
      (r) => {
        setVisitorToken(r.batchId, r.visitorToken);
        setCurrentBatchId(r.batchId);
        set({ status: 'done', batchId: r.batchId });
      },
      (e: unknown) => set({ status: 'error', message: messageOf(e) }),
    )
    .finally(() => {
      current = null;
    });
  return current;
}

/** Live has taken the result (or the failure): back to idle. A pending request is left alone. */
export function consumeSample() {
  if (state.status === 'done' || state.status === 'error') set(IDLE);
}

export function subscribeSample(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** For tests: forget everything, including a request still in flight. */
export function resetSampleForTests() {
  current = null;
  state = IDLE;
  for (const l of listeners) l();
}
