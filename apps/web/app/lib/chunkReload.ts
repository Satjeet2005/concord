/**
 * Deploy skew: a tab opened before a deploy asks for a lazy route chunk whose hashed file no longer
 * exists. One reload fetches the new index and chunk names. A sessionStorage stamp stops a loop: a
 * second chunk failure within the window is shown as a normal error instead of reloading again.
 */
const KEY = 'concord:chunk-reload';
const WINDOW_MS = 60_000;

const PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
  /Loading (CSS )?chunk [\w-]+ failed/i,
];

export function isChunkLoadError(error: unknown): boolean {
  const text =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  return PATTERNS.some((p) => p.test(text));
}

/** Reloads once for a chunk-load failure. Returns true when it reloaded (the caller renders nothing more). */
export function reloadOnceForChunkError(
  error: unknown,
  now: () => number = Date.now,
  reload: () => void = () => window.location.reload(),
): boolean {
  if (!isChunkLoadError(error)) return false;
  try {
    const last = Number(sessionStorage.getItem(KEY));
    if (last && now() - last < WINDOW_MS) return false;
    sessionStorage.setItem(KEY, String(now()));
  } catch {
    return false; // no sessionStorage, no guard, so no reload: never risk a loop
  }
  reload();
  return true;
}
