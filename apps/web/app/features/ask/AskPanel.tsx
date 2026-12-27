import type { AskLink } from '@concord/contracts';
import { BadgeCheck, CircleAlert, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/ui/Button';
import { CitationChip } from '../../components/ui/CitationChip';
import { useCurrentBatchId } from '../../data/hooks';
import { readAskStream } from '../../lib/askStream';
import { ApiError } from '../../lib/http';
import { useSession } from '../../lib/session';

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
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const patch = (fn: (t: Turn) => Turn) =>
    setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? fn(t) : t)));

  async function submit() {
    const question = q.trim();
    if (!question || busy) return;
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
      if (!ctl.signal.aborted)
        patch((t) => ({
          ...t,
          error:
            e instanceof ApiError && e.status === 429
              ? 'Too many questions just now. Try again in a minute.'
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
      <ol
        className="m-0 flex min-h-0 flex-1 list-none flex-col gap-5 overflow-y-auto p-0"
        aria-live="polite"
      >
        {turns.length === 0 && (
          <li className="text-[13.5px] text-ink-secondary">
            Ask about a vendor, a status or a date range. Figures are checked against the ledger
            before they are shown.
          </li>
        )}
        {turns.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only
          <li key={i} className="space-y-2">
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
              <p className="m-0 inline-flex items-center gap-1 text-[12px] font-medium text-proven-ink">
                <BadgeCheck aria-hidden="true" className="size-4" /> Verified against the ledger
              </p>
            )}
            {t.verified === false && (
              <p className="m-0 inline-flex items-center gap-1 text-[12px] font-medium text-variance-ink">
                <CircleAlert aria-hidden="true" className="size-4" /> Not verified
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
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          aria-label="Your question"
          value={q}
          maxLength={MAX}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Which vendor has the most exceptions?"
          className="h-11 min-w-0 flex-1 rounded-full border border-card-border bg-surface px-4 text-[13.5px] text-ink"
        />
        <Button
          type="submit"
          variant="cta"
          disabled={busy || q.trim() === ''}
          icon={<Send aria-hidden="true" className="size-4" />}
        >
          Ask
        </Button>
      </form>
    </div>
  );
}
