import { TriangleAlert } from 'lucide-react';
import { useNavigate } from 'react-router';
import { GanttHeader, GanttSkeletonRow } from '../../components/data/GanttRow';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { StatusPill } from '../../components/ui/StatusPill';
import { consumeSample, SAMPLE_FAILED } from '../../lib/sampleStore';
import { STAGE_LABEL, STAGES } from '../../lib/steps';
import { useSampleBatch } from '../drop/useSampleBatch';

/**
 * Live while the sample batch request is in flight and there is no batch id yet. Honest by
 * construction: no counts, no stage ticks, nothing that moves on a timer. The waffle is an empty
 * outline and every stage of the trace is idle; real events replace this once the batch exists.
 */
export function SamplePending() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Card className="space-y-5 p-6">
        <div>
          <Eyebrow>Sample batch</Eyebrow>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h2 className="text-hero font-medium tracking-[-0.025em] text-ink">
              Setting up your sample batch…
            </h2>
            <StatusPill tone="action">Starting</StatusPill>
          </div>
        </div>
        <div
          role="img"
          aria-label="Invoices: none yet"
          className="h-7 rounded-[4px] border border-dashed border-card-border"
        />
      </Card>
      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-row-border px-6 py-4">
          <h3 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.065em] text-ink-muted">
            Pipeline trace · parse, extract, ground, validate, match, explain
          </h3>
        </div>
        <GanttHeader stages={STAGES.map((s) => STAGE_LABEL[s])} last="Evidence" />
        <ul className="list-none divide-y divide-row-border p-0">
          {['a', 'b', 'c'].map((k) => (
            <GanttSkeletonRow key={k} stages={STAGES.length} />
          ))}
        </ul>
      </Card>
    </div>
  );
}

/** Live when starting the sample batch failed: the reason, and the two ways out. */
export function SampleFailed({ message }: { message: string }) {
  const navigate = useNavigate();
  const { sample } = useSampleBatch();
  return (
    <Card>
      <EmptyState
        icon={TriangleAlert}
        title={SAMPLE_FAILED}
        action={
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button variant="cta" onClick={sample}>
              Try again
            </Button>
            <Button
              onClick={() => {
                consumeSample();
                navigate('/');
              }}
            >
              Back to home
            </Button>
          </div>
        }
      >
        {message === SAMPLE_FAILED ? 'Check your connection and try again.' : message}
      </EmptyState>
    </Card>
  );
}
