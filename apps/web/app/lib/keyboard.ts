import { useEffect } from 'react';

/** True when keystrokes belong to a text field, so single-letter shortcuts must stay out of the way. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export type Hotkey = {
  key: string;
  meta?: boolean;
  handler: (e: KeyboardEvent) => void;
  allowWhileTyping?: boolean;
};

/**
 * Registers keyboard shortcuts for the lifetime of a component. `meta` matches Cmd or Ctrl.
 * Plain keys are ignored while typing, while a modifier is held, and inside open dialogs
 * (dialogs own the keyboard; Esc is theirs).
 */
export function useHotkeys(keys: Hotkey[]) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      for (const k of keys) {
        if (e.key.toLowerCase() !== k.key.toLowerCase()) continue;
        const withMeta = e.metaKey || e.ctrlKey;
        if (k.meta ? !withMeta : withMeta || e.altKey) continue;
        if (!k.meta && !k.allowWhileTyping && isTyping(e.target)) continue;
        if (!k.meta && (e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) continue;
        k.handler(e);
        return;
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [keys]);
}
