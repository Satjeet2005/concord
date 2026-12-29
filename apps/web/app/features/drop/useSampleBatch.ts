import { useState } from 'react';
import { useNavigate } from 'react-router';
import { setCurrentBatchId, setVisitorToken } from '../../lib/batch';
import { ApiError } from '../../lib/http';
import { useSession } from '../../lib/session';

/**
 * The sample-batch action, shared by Drop and the landing page: `POST /v1/sample` (public, limited per
 * IP and by a daily cap), remember the batch, go to Live. A 429 is not an error to toast: `limit` holds
 * the server's sentence, which says whether it was the per-IP limit or the daily cap.
 */
export function useSampleBatch() {
  const { endpoints, reportError } = useSession();
  const navigate = useNavigate();
  const [sampling, setSampling] = useState(false);
  const [limit, setLimit] = useState<string | null>(null);

  async function sample() {
    setSampling(true);
    setLimit(null);
    try {
      const r = await endpoints.sampleBatch();
      setVisitorToken(r.batchId, r.visitorToken);
      setCurrentBatchId(r.batchId);
      navigate('/live');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'RATE_LIMITED') setLimit(e.message);
      else reportError(e);
    } finally {
      setSampling(false);
    }
  }
  return { sample, sampling, limit };
}
