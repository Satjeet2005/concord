import { useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { getSampleState, startSample, subscribeSample } from '../../lib/sampleStore';
import { useSession } from '../../lib/session';

/**
 * The sample-batch action shared by the landing page, the header pill, Drop and the empty states.
 * A click goes to /live in the same tick and starts the request in the shared store
 * (`lib/sampleStore.ts`), which outlives this component. Live shows it pending, failed or done. A
 * click while a request is pending does nothing: no second request, no second history entry.
 */
export function useSampleBatch() {
  const { endpoints } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const state = useSyncExternalStore(subscribeSample, getSampleState, getSampleState);

  function sample() {
    if (getSampleState().status === 'pending') return;
    void startSample(() => endpoints.sampleBatch());
    // Already on Live (an empty state or a failure): replace, so Back is not a stack of /live.
    navigate('/live', { replace: pathname === '/live' });
  }
  return { sample, sampling: state.status === 'pending' };
}
