/** Minimal controllable WebSocket for tests. */
export class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  closed = false;
  /** What the server echoed. Tests set `FakeSocket.echo` to simulate a bad server. */
  static echo = 'concord.v1';
  protocol = '';
  constructor(
    readonly url: string,
    readonly protocols?: string[],
  ) {
    FakeSocket.all.push(this);
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
  open() {
    this.protocol = FakeSocket.echo;
    this.onopen?.();
  }
  send(data: unknown) {
    this.onmessage?.({ data });
  }
  drop() {
    this.onclose?.();
  }
  static reset() {
    FakeSocket.all = [];
    FakeSocket.echo = 'concord.v1';
  }
  static get last(): FakeSocket {
    const s = FakeSocket.all[FakeSocket.all.length - 1];
    if (!s) throw new Error('no socket opened');
    return s;
  }
}
export const FakeWS = FakeSocket as unknown as typeof WebSocket;
