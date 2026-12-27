import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentViewer, release } from '../app/features/viewer/DocumentViewer';

// Each getDocumentProxy call returns a proxy shaped like pdf.js's (destroy is a function) that the
// test resolves by hand, so a load can finish before or after the document changes.
const h = vi.hoisted(() => {
  type Proxy = { id: number; destroy: () => Promise<void>; [k: string]: unknown };
  const state = {
    pending: [] as { proxy: Proxy; resolve: () => void }[],
    shape: 'real' as 'real' | 'no-destroy',
    n: 0,
    taskDestroyed: [] as number[],
  };
  return state;
});
const destroyed: number[] = [];

vi.mock('unpdf', () => ({
  getDocumentProxy: () =>
    new Promise((resolve) => {
      const id = ++h.n;
      const base = {
        id,
        numPages: 1,
        getPage: async () => ({
          getViewport: ({ scale }: { scale: number }) => ({
            width: 600 * scale,
            height: 800 * scale,
          }),
          render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
        }),
      };
      const proxy =
        h.shape === 'real'
          ? { ...base, destroy: async () => void destroyed.push(id) }
          : // a wrapper without destroy(): only the loading task can be freed
            { ...base, loadingTask: { destroy: async () => void h.taskDestroyed.push(id) } };
      h.pending.push({ proxy: proxy as never, resolve: () => resolve(proxy) });
    }),
}));

beforeEach(() => {
  h.pending = [];
  h.n = 0;
  h.shape = 'real';
  h.taskDestroyed = [];
  destroyed.length = 0;
  HTMLCanvasElement.prototype.getContext = (() => ({ setTransform() {} })) as never;
  vi.stubGlobal(
    'fetch',
    async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const props = { fields: [], activeKey: null, onHover: () => {}, onPick: () => {} };
const waitPending = (n: number) =>
  waitFor(() => expect(h.pending.length).toBeGreaterThanOrEqual(n));
const finish = (i: number) => act(async () => void h.pending[i]?.resolve());

describe('DocumentViewer lifecycle', () => {
  it('frees a load that resolves after the document changed, and never shows it', async () => {
    const { rerender } = render(<DocumentViewer url="/a.pdf" {...props} />);
    await waitPending(1);
    rerender(<DocumentViewer url="/b.pdf" {...props} />);
    await waitPending(2);
    await finish(0); // the stale one lands late
    expect(destroyed).toEqual([1]);
    await finish(1);
    expect(destroyed).toEqual([1]);
  });

  it('frees the loaded document when the id changes after the load, and again on unmount', async () => {
    const { rerender, unmount } = render(<DocumentViewer url="/a.pdf" {...props} />);
    await waitPending(1);
    await finish(0);
    rerender(<DocumentViewer url="/b.pdf" {...props} />);
    await waitFor(() => expect(destroyed).toEqual([1]));
    await waitPending(2);
    await finish(1);
    expect(() => unmount()).not.toThrow();
    expect(destroyed).toEqual([1, 2]);
  });

  it('unmounting mid-load frees the load when it lands', async () => {
    const { unmount } = render(<DocumentViewer url="/a.pdf" {...props} />);
    await waitPending(1);
    expect(() => unmount()).not.toThrow();
    await finish(0);
    expect(destroyed).toEqual([1]);
  });

  it('a document object with no destroy() does not take the page down', async () => {
    h.shape = 'no-destroy';
    const { rerender, unmount } = render(<DocumentViewer url="/a.pdf" {...props} />);
    await waitPending(1);
    await finish(0);
    expect(() => rerender(<DocumentViewer url="/b.pdf" {...props} />)).not.toThrow();
    await waitFor(() => expect(h.taskDestroyed).toEqual([1]));
    expect(() => unmount()).not.toThrow();
  });
});

describe('release', () => {
  it('ignores anything that cannot be destroyed', () => {
    for (const x of [
      null,
      undefined,
      {},
      { destroy: 'no' },
      {
        destroy: () => {
          throw new Error('x');
        },
      },
    ])
      expect(() => release(x)).not.toThrow();
  });
});
