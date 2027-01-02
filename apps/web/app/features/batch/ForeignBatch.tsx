import { Inbox, Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { useBatchAccess } from '../../data/hooks';
import { SampleIcon } from '../drop/SampleIcon';
import { useSampleBatch } from '../drop/useSampleBatch';

/**
 * Shown instead of a screen's content when the stored batch is a sample batch this session holds no
 * token for (a shared link, an expired 24 h token). Sample batches are private to the session that
 * started them (decision 0048), so the way forward is a batch of one's own.
 */
export function ForeignBatch() {
  const { sample, sampling, limit } = useSampleBatch();
  return (
    <EmptyState
      icon={Lock}
      title="This sample batch belongs to another session"
      action={
        <Button
          variant="cta"
          onClick={sample}
          disabled={sampling}
          icon={<SampleIcon sampling={sampling} />}
        >
          {sampling ? 'Starting…' : 'Run your own sample batch'}
        </Button>
      }
    >
      Sample batches are private to the browser session that started them. Run your own, or paste a
      demo token for a role from the role switcher.
      {limit && <span className="mt-2 block text-variance-ink">{limit}</span>}
    </EmptyState>
  );
}

/** Wraps a screen: the foreign-batch page when this session cannot read the batch, else the screen. */
export function BatchGate({ children }: { children: ReactNode }) {
  return useBatchAccess() === 'foreign' ? <ForeignBatch /> : children;
}

/**
 * Queue, Issues, Review and Live with no current batch: one way forward, the same sample-batch action
 * Drop and the landing page use.
 */
export function NoBatch({ title, children }: { title: string; children: ReactNode }) {
  const { sample, sampling, limit } = useSampleBatch();
  return (
    <EmptyState
      icon={Inbox}
      title={title}
      action={
        <Button
          variant="cta"
          onClick={sample}
          disabled={sampling}
          icon={<SampleIcon sampling={sampling} />}
        >
          {sampling ? 'Starting…' : 'Run the sample batch'}
        </Button>
      }
    >
      {children}
      {limit && (
        <span role="alert" className="mt-2 block text-variance-ink">
          {limit}
        </span>
      )}
    </EmptyState>
  );
}
