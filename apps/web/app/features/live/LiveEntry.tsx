import { type ReactNode, useEffect, useSyncExternalStore } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { getCurrentBatchId, setCurrentBatchId } from '../../lib/batch';
import { consumeSample, getSampleState, subscribeSample } from '../../lib/sampleStore';
import { SampleFailed, SamplePending } from './SampleStatus';

/**
 * The door to Live. While a sample batch is starting it shows the pending view (no batch id yet); if
 * the start failed, the failure with its two actions. When the request returns, the batch id is
 * already stored: the URL is replaced with /live?batch=<id> (so Back goes to where the click was, not
 * to the pending state) and the screen below connects. A `?batch=` in the URL (a shared link) is
 * remembered as the current batch. Reloading during the wait lands here with nothing pending: the
 * normal no-batch state, and nothing is started for you.
 */
export function LiveEntry({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribeSample, getSampleState, getSampleState);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const urlBatch = params.get('batch');

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the URL's batch matters; the stored id is read at that moment
  useEffect(() => {
    if (urlBatch && urlBatch !== getCurrentBatchId()) setCurrentBatchId(urlBatch);
  }, [urlBatch]);

  useEffect(() => {
    if (state.status !== 'done') return;
    navigate(`/live?batch=${encodeURIComponent(state.batchId)}`, { replace: true });
    consumeSample();
  }, [state, navigate]);

  // Leaving Live forgets a failure, so it is not shown again on the next visit.
  useEffect(
    () => () => {
      if (getSampleState().status === 'error') consumeSample();
    },
    [],
  );

  if (state.status === 'pending') return <SamplePending />;
  if (state.status === 'error') return <SampleFailed message={state.message} />;
  return children;
}
