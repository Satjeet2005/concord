import { useEffect, useRef, useState } from 'react';
import { BatchSocket, type SocketStatus } from './batchSocket';
import type { BatchState, ConcordEvent } from './types';

const MAX_EVENTS = 500;

/**
 * Live state for one batch from the BatchAgent WebSocket. `state` is the Agent's synced BatchState,
 * `events` the most recent ConcordEvents (newest last, capped), `status` drives the reconnect banner.
 * `onResync` runs after each reconnect so the caller can refetch what it holds from REST.
 */
export function useBatch(opts: {
  batchId: string | null;
  wsBaseUrl: string;
  getToken: () => string | null;
  onResync?: () => void;
  WebSocketImpl?: typeof WebSocket;
}) {
  const [state, setState] = useState<BatchState | null>(null);
  const [events, setEvents] = useState<ConcordEvent[]>([]);
  const [status, setStatus] = useState<SocketStatus>('closed');
  const resync = useRef(opts.onResync);
  resync.current = opts.onResync;
  const getToken = useRef(opts.getToken);
  getToken.current = opts.getToken;

  const { batchId, wsBaseUrl, WebSocketImpl } = opts;
  useEffect(() => {
    if (!batchId) return;
    setState(null);
    setEvents([]);
    const sock = new BatchSocket({
      baseUrl: wsBaseUrl,
      batchId,
      getToken: () => getToken.current(),
      onState: setState,
      onEvent: (e) => setEvents((xs) => [...xs.slice(-(MAX_EVENTS - 1)), e]),
      onStatus: setStatus,
      onResync: () => resync.current?.(),
      ...(WebSocketImpl ? { WebSocketImpl } : {}),
    });
    sock.connect();
    return () => sock.close();
  }, [batchId, wsBaseUrl, WebSocketImpl]);

  return { state, events, status };
}
