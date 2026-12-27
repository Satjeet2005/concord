import { Link } from 'react-router';
import { Modal } from '../../components/ui/Overlay';
import { useSampleBatch } from '../drop/useSampleBatch';
import { pct, splitLabel, stats } from './stats';

export type ModalKey = 'demo' | 'evals' | 'arch';

const STACK: [string, string][] = [
  ['Cloudflare Workers + Hono', 'The API and the app are served from the edge.'],
  ['Workflows', 'One Workflow instance per document, PO group and exception invoice: the fan-out.'],
  ['D1', 'Invoices, fields, exceptions, decisions and the audit trail.'],
  ['KV', 'Demo tokens and the cache of embeddings.'],
  ['Vectorize + Workers AI embeddings', 'Retrieval over the AP policy and vendor contracts.'],
  ['Gemini through AI Gateway', 'Reads the PDFs and writes the explanations. It never decides.'],
  ['packages/core', 'Plain TypeScript: GSTIN, tax maths, matching and routing, in integer paise.'],
];

const TITLES: Record<ModalKey, [string, string]> = {
  demo: ['Live demo', 'The sample batch'],
  evals: ['Eval gate', `Measured on the ${splitLabel()}`],
  arch: ['Architecture', 'What runs where'],
};

/** The three pre-workspace views. Real content only: figures from landing-stats.json, no placeholders. */
export function InfoModal({ which, onClose }: { which: ModalKey | null; onClose: () => void }) {
  const cta = useSampleBatch();
  const [title, description] = TITLES[which ?? 'demo'];
  return (
    <Modal open={which !== null} onClose={onClose} title={title} description={description}>
      <div className="space-y-4 p-6 text-[13.5px] text-ink-secondary">
        {which === 'demo' && (
          <>
            <p>
              {stats.sample
                ? `The sample batch is ${stats.sample.files} generated PDFs from ${stats.sample.cases} cases of the dev split: purchase orders, goods receipts and tax invoices, one case for every kind of exception.`
                : 'The sample batch is a set of generated PDFs: purchase orders, goods receipts and tax invoices.'}{' '}
              All of it is synthetic. Loading it runs the real pipeline.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={cta.sampling}
                onClick={() => void cta.sample()}
                className="inline-flex h-11 cursor-pointer items-center rounded-full bg-action-cta px-5 text-[13.5px] font-medium text-ink-inverse hover:bg-action-cta-hover disabled:opacity-60"
              >
                {cta.sampling ? 'Loading the sample…' : 'Load sample batch'}
              </button>
              <Link to="/drop" className="text-[13.5px] font-medium text-action-ink underline">
                Or drop your own PDFs
              </Link>
            </div>
            {cta.limit && (
              <p
                role="alert"
                className="rounded-[14px] bg-variance-wash px-4 py-2.5 text-variance-ink"
              >
                {cta.limit}
              </p>
            )}
          </>
        )}
        {which === 'evals' && (
          <>
            <dl className="grid grid-cols-2 gap-3">
              {[
                ['False approvals', String(stats.falseApprovals)],
                ['Exception recall', pct(stats.metrics.exceptionRecall)],
                ['Exception precision', pct(stats.metrics.exceptionPrecision)],
                ['Field accuracy', pct(stats.metrics.fieldAccuracy)],
                ['Grounded rate', pct(stats.metrics.groundedRate)],
                ['Route accuracy', pct(stats.metrics.routeAccuracy)],
              ].map(([k, v]) => (
                <div
                  key={k}
                  className="rounded-[14px] border border-border bg-surface-subtle px-3.5 py-3"
                >
                  <dt className="font-mono text-[10px] uppercase tracking-[0.07em] text-ink-muted">
                    {k}
                  </dt>
                  <dd className="mt-0.5 text-[20px] font-medium tabular-nums text-ink">{v}</dd>
                </div>
              ))}
            </dl>
            <p>
              {stats.codes ? `Across ${stats.codes} exception codes. ` : ''}Measured on the{' '}
              {splitLabel()}, the split used for tuning; the held-out test split is scored only in
              CI.
            </p>
            <p>
              The PR gate runs the evals on every pull request and blocks it on any false approval:
              an invoice approved that a person should have seen.
            </p>
            <Link to="/evals" className="text-[13.5px] font-medium text-action-ink underline">
              Open the eval scoreboard
            </Link>
          </>
        )}
        {which === 'arch' && (
          <>
            <ul className="m-0 list-none space-y-2.5 p-0">
              {STACK.map(([k, v]) => (
                <li
                  key={k}
                  className="rounded-[14px] border border-border bg-surface-subtle px-3.5 py-2.5"
                >
                  <span className="block font-medium text-ink">{k}</span>
                  <span className="text-[12.5px]">{v}</span>
                </li>
              ))}
            </ul>
            <p>
              The model reads and explains. Status, amounts, exception codes and the approver come
              only from core.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
