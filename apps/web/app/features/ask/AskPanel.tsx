import type { AskLink } from '@concord/contracts';
import { BadgeCheck, CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { BrandOrb } from '../../components/shell/BrandOrb';
import { Button } from '../../components/ui/Button';
import { CitationChip } from '../../components/ui/CitationChip';
import { Keycap } from '../../components/ui/Keycap';
import { StatusPill } from '../../components/ui/StatusPill';
import { useCurrentBatchId } from '../../data/hooks';
import { readAskStream } from '../../lib/askStream';
import { ApiError } from '../../lib/http';
import { useSession } from '../../lib/session';
import { SUGGESTIONS } from './suggestions';

type Turn = {
  question: string;
  text: string;
  /** null while the answer streams, then the server's verdict. */
  verified: boolean | null;
  links: AskLink[];
  error: string | null;
};

const MAX = 500;

/**
 * Read-only questions about the ledger (G10). The server verifies every figure before it streams; when
 * it cannot, it sends its fixed fallback sentence with `verified: false`, which is shown as it came.
 */
export function AskPanel({ onNavigate }: { onNavigate?: () => void }) {
  const { endpoints } = useSession();
  const current = useCurrentBatchId();
  // The fixture batch id means nothing to the API.
  const batchId = current.isFixture ? null : current.batchId;
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  // Visitor sessions share a daily question cap; past it, asking again today would only be refused.
  const [dailyLimit, setDailyLimit] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const patch = (fn: (t: Turn) => Turn) =>
    setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? fn(t) : t)));

  async function submit(preset?: string) {
    const question = (preset ?? q).trim();
    if (!question || busy || dailyLimit) return;
    setQ('');
    setBusy(true);
    setTurns((ts) => [...ts, { question, text: '', verified: null, links: [], error: null }]);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const res = await endpoints.ask({ question, ...(batchId ? { batchId } : {}) }, ctl.signal);
      for await (const e of readAskStream(res)) {
        if (e.type === 'text') patch((t) => ({ ...t, text: t.text + e.delta }));
        else if (e.type === 'citations')
          patch((t) => ({ ...t, verified: e.data.verified, links: e.data.links }));
        else patch((t) => ({ ...t, error: e.message }));
      }
    } catch (e) {
      if (e instanceof ApiError && e.scope === 'visitor-daily') setDailyLimit(true);
      if (!ctl.signal.aborted)
        patch((t) => ({
          ...t,
          error:
            e instanceof ApiError && e.status === 429
              ? e.scope === 'visitor-daily'
                ? e.message
                : 'Too many questions just now. Try again in a minute.'
              : e instanceof Error
                ? e.message
                : 'The question failed.',
        }));
    } finally {
      setBusy(false);
    }
  }

  const open = (l: AskLink) => {
    if (l.kind !== 'invoice') return;
    onNavigate?.();
    navigate(`/queue/${l.id}`);
  };

  return (
    <div className="flex h-full flex-col gap-4 px-6 py-5">
      <form
        className="flex items-center gap-2 rounded-full bg-surface py-1.5 pr-1.5 pl-4 shadow-pill"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <BrandOrb size={26} className="shrink-0" />
        <input
          aria-label="Your question"
          value={q}
          maxLength={MAX}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Which vendor has the most exceptions?"
          className="h-9 min-w-0 flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-muted"
        />
        <Button
          type="submit"
          variant="cta"
          disabled={busy || dailyLimit || q.trim() === ''}
          keyHint={<Keycap>↵</Keycap>}
        >
          Ask
        </Button>
      </form>
      {turns.length === 0 && (
        <>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Example questions">
            {SUGGESTIONS.map((s) => (
              <li key={s.text}>
                <button
                  type="button"
                  onClick={() => void submit(s.text)}
                  disabled={busy || dailyLimit}
                  className="rounded-full bg-surface px-3.5 py-2 text-[13px] text-ink shadow-pill transition-colors duration-[120ms] hover:bg-surface-subtle disabled:opacity-60"
                >
                  {s.text}
                </button>
              </li>
            ))}
          </ul>
          <p className="m-0 text-[13px] text-ink-secondary">
            Ask about a vendor, a status or a date range. Figures are checked against the ledger
            before they are shown.
          </p>
        </>
      )}
      <ol
        className="m-0 flex min-h-0 flex-1 list-none flex-col gap-4 overflow-y-auto p-0"
        aria-live="polite"
      >
        {turns.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only
          <li key={i} className="space-y-2 rounded-card bg-surface p-4 shadow-card">
            <p className="m-0 text-[13px] font-medium text-ink">{t.question}</p>
            {t.error ? (
              <p role="alert" className="m-0 text-[13.5px] text-blocked-ink">
                {t.error}
              </p>
            ) : (
              <p className="m-0 whitespace-pre-wrap text-[13.5px] text-ink-secondary">
                {t.text || (t.verified === null ? 'Checking the ledger…' : '')}
              </p>
            )}
            {t.verified === true && (
              <p className="m-0">
                <StatusPill tone="proven" icon={BadgeCheck}>
                  Verified against the ledger
                </StatusPill>
              </p>
            )}
            {t.verified === false && (
              <p className="m-0">
                <StatusPill tone="variance" icon={CircleAlert}>
                  Not verified
                </StatusPill>
              </p>
            )}
            {t.verified === true && t.links.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {t.links.map((l) => (
                  <CitationChip
                    key={`${l.resultId}:${l.kind}:${l.id}`}
                    {...(l.kind === 'invoice' ? { onClick: () => open(l) } : {})}
                    title={`${l.kind} ${l.id}`}
                  >
                    {l.kind}/{l.id.slice(-8)}
                  </CitationChip>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
