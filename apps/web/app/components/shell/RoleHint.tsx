import { dismissRoleHint, useRoleHintDismissed } from '../../lib/roleHint';
import { useSession } from '../../lib/session';

/**
 * The one-time role hint, for a visitor who starts as Manager. It is a row of the page header, right
 * under the role switcher with an arrow at it: part of the layout, so it pushes the page down while
 * it is open and never sits over a button. (A floating popover hung from the switcher lands on the
 * page's top-right actions at every width from 1280 up.) Dismissed by "Got it" or by picking a role
 * (`dismissRoleHint`), and remembered for the tab.
 */
export function RoleHint() {
  const { role, visitor, admin } = useSession();
  const dismissed = useRoleHintDismissed();
  if (!visitor || admin || role !== 'manager' || dismissed) return null;
  return (
    <div
      role="status"
      className="relative flex max-w-[30rem] items-center gap-4 rounded-[14px] border border-card-border bg-surface px-4 py-2.5 text-[12.5px] leading-snug text-ink-secondary shadow-card"
    >
      {/* Points at the role pill, the last pill of the row above (about half its width from the edge). */}
      <span
        aria-hidden="true"
        className="absolute -top-[6px] right-[3.25rem] size-2.5 rotate-45 border-t border-l border-card-border bg-surface"
      />
      <p>You're acting as Manager. Switch to Clerk to see what needs a higher approver.</p>
      <button
        type="button"
        onClick={dismissRoleHint}
        className="shrink-0 rounded-[6px] text-[12.5px] font-medium text-action-ink underline"
      >
        Got it
      </button>
    </div>
  );
}
