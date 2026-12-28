import { Link } from 'react-router';
import { Modal } from '../../components/ui/Overlay';
import { useSampleBatch } from '../drop/useSampleBatch';
import { stats } from './stats';

/** The live-demo dialog: what the sample batch is, from landing-stats.json, and the way to load it. */
export function InfoModal({ which, onClose }: { which: 'demo' | null; onClose: () => void }) {
  const cta = useSampleBatch();
  return (
    <Modal open={which !== null} onClose={onClose} title="Live demo" description="The sample batch">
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
      </div>
    </Modal>
  );
}
