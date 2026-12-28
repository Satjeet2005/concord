import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BatchSocket, defaultBackoff, parseFrame } from '../app/lib/batchSocket';
import { useBatch } from '../app/lib/useBatch';
import { FakeSocket, FakeWS } from './fakeSocket';

beforeEach(() => {
  FakeSocket.reset();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const counts = { docs: 2, invoices: 2, ready: 1, exception: 1, on_hold: 0, approved: 0, failed: 0 };

describe('parseFrame', () => {
  it('reads state syncs and v1 events, ignores everything else', () => {
    expect(
      parseFrame(
        JSON.stringify({
          type: 'cf_agent_state',
          state: { batchId: 'b', status: 'idle', docs: {}, counts },
        }),
      ),
    ).toHaveProperty('state.batchId', 'b');
    expect(parseFrame(JSON.stringify({ v: 1, type: 'batch.done', counts }))).toHaveProperty(
      'event.type',
      'batch.done',
    );
    expect(parseFrame(JSON.stringify({ v: 2, type: 'batch.done' }))).toBeNull();
    expect(parseFrame(JSON.stringify({ v: 1, type: 'mystery' }))).toBeNull();
    expect(parseFrame('not json')).toBeNull();
    expect(parseFrame(new ArrayBuffer(2))).toBeNull();
  });
});

describe('BatchSocket subprotocol contract', () => {
  const base = {
    baseUrl: 'ws://api.test',
    batchId: 'b',
    onState: () => {},
    onEvent: () => {},
    onResync: () => {},
    WebSocketImpl: FakeWS,
  };
  it('offers only concord.v1 when there is no token, or the token has characters a subprotocol cannot carry', () => {
    new BatchSocket({ ...base, getToken: () => null, onStatus: () => {} }).connect();
    expect(FakeSocket.last.protocols).toEqual(['concord.v1']);
    new BatchSocket({ ...base, getToken: () => 'bad token;x', onStatus: () => {} }).connect();
    expect(FakeSocket.last.protocols).toEqual(['concord.v1']);
  });
  it('stops, and does not retry, when the server does not echo concord.v1', () => {
    FakeSocket.echo = '';
    const status: string[] = [];
    new BatchSocket({ ...base, getToken: () => 'tok', onStatus: (x) => status.push(x) }).connect();
    FakeSocket.last.open();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(status.at(-1)).toBe('closed');
  });
  it('never puts the token in the URL', () => {
    new BatchSocket({ ...base, getToken: () => 'secret-token', onStatus: () => {} }).connect();
    expect(FakeSocket.last.url).not.toContain('secret-token');
  });
});

describe('BatchSocket', () => {
  function make(extra: Partial<ConstructorParameters<typeof BatchSocket>[0]> = {}) {
    const calls = { status: [] as string[], resync: 0, events: [] as unknown[] };
    const s = new BatchSocket({
      baseUrl: 'ws://api.test',
      batchId: 'bat 1',
      getToken: () => 'tok.en-1_x',
      onState: () => {},
      onEvent: (e) => calls.events.push(e),
      onStatus: (x) => calls.status.push(x),
      onResync: () => {
        calls.resync++;
      },
      WebSocketImpl: FakeWS,
      ...extra,
    });
    return { s, calls };
  }

  it('connects to the Agents route with the token in the subprotocols, not the URL', () => {
    const { s, calls } = make();
    s.connect();
    expect(FakeSocket.last.url).toBe('ws://api.test/agents/batch-agent/bat%201');
    expect(FakeSocket.last.protocols).toEqual(['concord.v1', 'bearer.tok.en-1_x']);
    FakeSocket.last.open();
    expect(calls.status).toEqual(['connecting', 'open']);
    expect(calls.resync).toBe(0);
  });

  it('reconnects with backoff after a drop and resyncs only on the reconnect', () => {
    const { s, calls } = make();
    s.connect();
    FakeSocket.last.open();
    FakeSocket.last.drop();
    expect(calls.status.at(-1)).toBe('reconnecting');
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(defaultBackoff(0) - 1);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.last.open();
    expect(calls.status.at(-1)).toBe('open');
    expect(calls.resync).toBe(1);
  });

  it('backs off exponentially while the server stays down, and resets after success', () => {
    const { s } = make();
    s.connect();
    FakeSocket.last.drop();
    vi.advanceTimersByTime(defaultBackoff(0));
    FakeSocket.last.drop();
    vi.advanceTimersByTime(defaultBackoff(1) - 1);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);
    expect(defaultBackoff(10)).toBe(8000);
  });

  it('does not reconnect after close()', () => {
    const { s, calls } = make();
    s.connect();
    FakeSocket.last.open();
    s.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(calls.status.at(-1)).toBe('closed');
  });
});

describe('useBatch', () => {
  it('exposes synced state and events, and refetches through onResync after a reconnect', () => {
    const onResync = vi.fn();
    const { result, unmount } = renderHook(() =>
      useBatch({
        batchId: 'b1',
        wsBaseUrl: 'ws://api.test',
        getToken: () => null,

        onResync,
        WebSocketImpl: FakeWS,
      }),
    );
    expect(result.current.status).toBe('connecting');
    act(() => FakeSocket.last.open());
    act(() =>
      FakeSocket.last.send(
        JSON.stringify({
          type: 'cf_agent_state',
          state: { batchId: 'b1', status: 'processing', docs: {}, counts },
        }),
      ),
    );
    act(() =>
      FakeSocket.last.send(
        JSON.stringify({ v: 1, type: 'step', docId: 'd1', step: 'parse', status: 'done', ms: 12 }),
      ),
    );
    expect(result.current.state?.status).toBe('processing');
    expect(result.current.events).toHaveLength(1);
    act(() => FakeSocket.last.drop());
    expect(result.current.status).toBe('reconnecting');
    act(() => vi.advanceTimersByTime(500));
    act(() => FakeSocket.last.open());
    expect(result.current.status).toBe('open');
    expect(onResync).toHaveBeenCalledTimes(1);
    unmount();
    expect(FakeSocket.last.closed).toBe(true);
  });

  it('opens nothing without a batch id', () => {
    renderHook(() =>
      useBatch({
        batchId: null,
        wsBaseUrl: 'ws://api.test',
        getToken: () => null,

        WebSocketImpl: FakeWS,
      }),
    );
    expect(FakeSocket.all).toHaveLength(0);
  });
});
