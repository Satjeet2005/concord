import type { BatchState, ConcordEvent } from './types';

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export type BatchSocketOptions = {
  /** `ws://host` or `wss://host`; the Agents SDK route `/agents/batch-agent/:batchId` is appended. */
  baseUrl: string;
  batchId: string;
  getToken: () => string | null;
  onState: (s: BatchState) => void;
  onEvent: (e: ConcordEvent) => void;
  onStatus: (s: SocketStatus) => void;
  /** Called after every successful reconnect (not the first connect): refetch REST state here. */
  onResync: () => void;
  WebSocketImpl?: typeof WebSocket;
  /** Backoff: 500 ms, doubling, capped. Injectable for tests. */
  backoff?: (attempt: number) => number;
};

export const defaultBackoff = (attempt: number) => Math.min(8000, 500 * 2 ** attempt);

export const PROTOCOL = 'concord.v1';
const TOKEN_OK = /^[A-Za-z0-9._-]+$/;
const EVENT_TYPES = new Set(['step', 'invoice.status', 'agent.delta', 'agent.tool', 'batch.done']);

/**
 * Wire format, to confirm at T-24: the Agents SDK sends `{ type: 'cf_agent_state', state }` whenever
 * the Agent's state changes (and once on connect); ConcordEvents arrive as plain JSON frames with
 * `v: 1`. Unknown frames are ignored, never thrown on.
 */
export function parseFrame(data: unknown): { state: BatchState } | { event: ConcordEvent } | null {
  if (typeof data !== 'string') return null;
  let msg: unknown;
  try {
    msg = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof msg !== 'object' || msg === null) return null;
  const m = msg as { type?: unknown; state?: unknown; v?: unknown };
  if (m.type === 'cf_agent_state' && typeof m.state === 'object' && m.state !== null)
    return { state: m.state as BatchState };
  if (m.v === 1 && typeof m.type === 'string' && EVENT_TYPES.has(m.type))
    return { event: msg as ConcordEvent };
  return null;
}

export class BatchSocket {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private everOpened = false;

  constructor(private readonly o: BatchSocketOptions) {}

  connect(): void {
    this.stopped = false;
    this.open();
  }

  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.ws?.close();
    this.ws = null;
    this.o.onStatus('closed');
  }

  private open(): void {
    const Impl = this.o.WebSocketImpl ?? WebSocket;
    this.o.onStatus(this.everOpened ? 'reconnecting' : 'connecting');
    // Decision 0031: the token travels in Sec-WebSocket-Protocol, never in the URL. The server echoes
    // only `concord.v1`, so the token is never reflected back. Demo tokens are letters, digits, - _ .
    const token = this.o.getToken();
    const protocols = token && TOKEN_OK.test(token) ? [PROTOCOL, `bearer.${token}`] : [PROTOCOL];
    const ws = new Impl(
      `${this.o.baseUrl.replace(/\/$/, '')}/agents/batch-agent/${encodeURIComponent(this.o.batchId)}`,
      protocols,
    );
    this.ws = ws;
    ws.onopen = () => {
      // The server must accept the subprotocol by echoing exactly `concord.v1` (and nothing carrying
      // the token). Anything else means we are not talking to the BatchAgent contract: stop.
      if (ws.protocol !== PROTOCOL) {
        this.stopped = true;
        ws.close();
        this.o.onStatus('closed');
        return;
      }
      this.attempt = 0;
      this.o.onStatus('open');
      if (this.everOpened) this.o.onResync();
      this.everOpened = true;
    };
    ws.onmessage = (ev) => {
      const frame = parseFrame(ev.data);
      if (!frame) return;
      if ('state' in frame) this.o.onState(frame.state);
      else this.o.onEvent(frame.event);
    };
    ws.onclose = () => {
      if (this.stopped || this.ws !== ws) return;
      this.o.onStatus('reconnecting');
      this.timer = setTimeout(
        () => this.open(),
        (this.o.backoff ?? defaultBackoff)(this.attempt++),
      );
    };
    ws.onerror = () => ws.close();
  }
}
