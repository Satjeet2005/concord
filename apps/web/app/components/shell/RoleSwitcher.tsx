import { ROLE_ORDER } from '@concord/contracts';
import { Check, KeyRound, UserRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useSession } from '../../lib/session';
import type { Role } from '../../lib/types';
import { Button } from '../ui/Button';
import { Popover } from '../ui/Popover';

const HINT_KEY = 'concord.roleHint.v1';
function readHintDismissed(): boolean {
  try {
    return sessionStorage.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}

const LABEL: Record<Role, string> = { clerk: 'Clerk', manager: 'Manager', cfo: 'CFO' };

/**
 * Demo role switcher. It decides which bearer token the client sends; the server still enforces
 * `required_role` and the approval limit. A role without a token asks for one to be pasted.
 */
export function RoleSwitcher() {
  const { role, setRole, tokenFor, setToken, hasToken, visitor, admin } = useSession();
  const [draft, setDraft] = useState('');
  const [hintGone, setHintGone] = useState(readHintDismissed);
  const showHint = visitor && !admin && role === 'manager' && !hintGone;
  function dismissHint() {
    setHintGone(true);
    try {
      sessionStorage.setItem(HINT_KEY, '1');
    } catch {
      // Storage blocked: the hint stays gone for this page load.
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (draft.trim()) setToken(role, draft);
    setDraft('');
  }

  return (
    <div className="relative">
      <Popover
        label="Switch demo role"
        align="right"
        className="w-72"
        trigger={({ props }) => (
          <Button {...props} icon={<UserRound aria-hidden="true" className="size-4" />}>
            {LABEL[role]}
            {!hasToken && admin && (
              <span className="rounded-full bg-variance-wash px-2 py-0.5 text-[11px] text-variance-ink">
                no token
              </span>
            )}
          </Button>
        )}
      >
        <div role="radiogroup" aria-label="Role" className="flex flex-col">
          {ROLE_ORDER.map((r) => (
            // biome-ignore lint/a11y/useSemanticElements: menu-style radio rows
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={r === role}
              onClick={() => {
                setRole(r);
                dismissHint();
              }}
              className="flex items-center justify-between rounded-[10px] px-3 py-2 text-left text-[13.5px] hover:bg-surface-subtle"
            >
              <span className="text-ink">
                {LABEL[r]}
                {tokenFor(r) === null && admin && !visitor && (
                  <span className="ml-2 text-[12px] text-ink-muted">no token</span>
                )}
              </span>
              {r === role && <Check aria-hidden="true" className="size-4 text-proven" />}
            </button>
          ))}
        </div>
        {visitor && !admin && (
          <p className="mt-2 border-t border-border p-2 pt-3 text-[12px] text-ink-secondary">
            This sample batch is yours: the role only changes what you may decide.
          </p>
        )}
        {!hasToken && admin && (
          <form
            onSubmit={save}
            className="mt-2 flex flex-col gap-2 border-t border-border p-2 pt-3"
          >
            <label htmlFor="role-token" className="text-[12px] text-ink-secondary">
              Paste the {LABEL[role]} demo token
            </label>
            <input
              id="role-token"
              type="password"
              autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="h-9 rounded-[10px] border border-card-border px-3 font-mono text-[12px]"
            />
            <Button
              type="submit"
              size="sm"
              variant="cta"
              icon={<KeyRound aria-hidden="true" className="size-3.5" />}
            >
              Use token
            </Button>
          </form>
        )}
      </Popover>
      {showHint && (
        <div
          role="status"
          className="absolute right-0 top-full z-40 mt-2 w-72 rounded-[14px] border border-card-border bg-surface p-3 text-[12.5px] text-ink-secondary shadow-card"
        >
          <p>You're acting as Manager. Switch to Clerk to see what needs a higher approver.</p>
          <button
            type="button"
            onClick={dismissHint}
            className="mt-2 rounded-[6px] text-[12.5px] font-medium text-action-ink underline"
          >
            Got it
          </button>
        </div>
      )}
    </div>
  );
}
