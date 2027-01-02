import { useSyncExternalStore } from 'react';

/**
 * The one-time role hint: shown to a visitor acting as Manager until "Got it" or until a role is
 * picked. The switcher dismisses it and the header draws it, so the flag lives here, not in either.
 * sessionStorage is the record (a new tab starts fresh, a reload does not bring it back); the
 * in-memory flag only covers storage being blocked, for the rest of the page load.
 */
export const HINT_KEY = 'concord.roleHint.v1';

let blocked = false;
const listeners = new Set<() => void>();

function gone(): boolean {
  if (blocked) return true;
  try {
    return sessionStorage.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissRoleHint() {
  try {
    sessionStorage.setItem(HINT_KEY, '1');
  } catch {
    blocked = true;
  }
  for (const l of listeners) l();
}

/** True once the hint has been dismissed. The server render counts it as dismissed: it draws nothing. */
export function useRoleHintDismissed(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    gone,
    () => true,
  );
}
