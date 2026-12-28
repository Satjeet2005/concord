import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { covers, DocumentViewer, type ViewerField } from '../app/features/viewer/DocumentViewer';
import { axeViolations } from './axe';

// pdf.js is mocked: 600 x 800 pt pages, 2 pages. What is under test is the geometry and the wiring.
vi.mock('unpdf', () => ({
  getDocumentProxy: async () => ({
    numPages: 2,
    destroy: async () => {},
    getPage: async () => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
    }),
  }),
}));

const fields: ViewerField[] = [
  {
    key: 'header.invoiceNumber',
    label: 'Invoice number',
    boxes: [{ page: 1, x: 100, y: 50, w: 80, h: 10 }],
  },
  {
    key: 'header.grandTotal',
    label: 'Grand total',
    boxes: [{ page: 2, x: 400, y: 300, w: 60, h: 12 }],
  },
  {
    key: 'line.1.quantity',
    label: 'Line 1 · quantity',
    boxes: [{ page: 1, x: 10, y: 200, w: 20, h: 10 }],
  },
];

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 }),
  );
  HTMLCanvasElement.prototype.getContext = (() => ({ setTransform() {} })) as never;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 602 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const setup = (over: Partial<Parameters<typeof DocumentViewer>[0]> = {}) => {
  const onHover = vi.fn();
  const onPick = vi.fn();
  const r = render(
    <DocumentViewer
      url="/x.pdf"
      fields={fields}
      activeKey={null}
      onHover={onHover}
      onPick={onPick}
      {...over}
    />,
  );
  return { onHover, onPick, ...r };
};

describe('DocumentViewer', () => {
  it('puts each box where its PDF points land at the current scale (top-left origin)', async () => {
    setup();
    const b = await screen.findByRole('button', { name: 'Invoice number' });
    // fit width: (602 - 2) / 600 = 1, so points are pixels; the box is padded by 2px x and 1px y
    expect(b.style.left).toBe('98px');
    expect(b.style.top).toBe('49px');
    expect(b.style.width).toBe('84px');
    expect(b.style.height).toBe('12px');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' })); // fit (1.0) -> 1.25
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Invoice number' }).style.left).toBe('123px'),
    );
    expect(screen.getByText('125%')).toBeTruthy();
  });

  it('shows only the boxes on the current page, and pages with the arrows', async () => {
    setup();
    await screen.findByRole('button', { name: 'Invoice number' });
    expect(screen.queryByRole('button', { name: 'Grand total' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByRole('button', { name: 'Grand total' });
    expect(screen.queryByRole('button', { name: 'Invoice number' })).toBeNull();
    expect(screen.getByText('Page 2 of 2')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('reports hover and click on a box by field key', async () => {
    const { onHover, onPick } = setup();
    const b = await screen.findByRole('button', { name: 'Invoice number' });
    fireEvent.mouseEnter(b);
    expect(onHover).toHaveBeenCalledWith('header.invoiceNumber');
    fireEvent.mouseLeave(b);
    expect(onHover).toHaveBeenLastCalledWith(null);
    fireEvent.click(b);
    expect(onPick).toHaveBeenCalledWith('header.invoiceNumber');
  });

  it('highlights the active field, and a line key covers its cells', async () => {
    setup({ activeKey: 'line.1' });
    const b = await screen.findByRole('button', { name: 'Line 1 · quantity' });
    expect(b.getAttribute('data-active')).toBe('true');
    expect(
      screen.getByRole('button', { name: 'Invoice number' }).getAttribute('data-active'),
    ).toBeNull();
    expect(covers('line.1', 'line.10.quantity')).toBe(false);
    expect(covers('line.1', 'line.1.quantity')).toBe(true);
  });

  it('jumps to the page of a field hovered in the list', async () => {
    setup({ activeKey: 'header.grandTotal' });
    await screen.findByRole('button', { name: 'Grand total' });
    expect(screen.getByText('Page 2 of 2')).toBeTruthy();
  });

  it('says so when the document cannot be loaded', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    setup();
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /Could not load the document \(404\)/,
    );
  });

  it('has no axe violations', async () => {
    const { container } = setup();
    await screen.findByRole('button', { name: 'Invoice number' });
    expect(await axeViolations(container)).toEqual([]);
  });
});
