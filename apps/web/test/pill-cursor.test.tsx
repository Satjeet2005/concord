import { fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { LandingPage } from '../app/features/landing/LandingPage';
import { SessionProvider } from '../app/lib/session';

/** The pill cursor (LANDING_DESIGN.md §9): a data-cursor element turns the lens into a labelled pill. */
function mem(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}
function media(matching: (q: string) => boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: matching(q),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}
function mount() {
  const router = createMemoryRouter([
    { path: '/', element: <LandingPage /> },
    { path: '/queue', element: <h1>queue</h1> },
  ]);
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
beforeEach(() => {
  media(() => false);
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(() => vi.unstubAllGlobals());

const cursor = () => screen.getByTestId('cursor');
const label = () => screen.getByTestId('cursor-label').textContent;

/** Prototype data-cursor label → the element it sits on in the current landing. */
const MAP: [string, RegExp, string][] = [
  ['Home', /Concord home/, 'brand button'],
  ['Preview', /Live demo/, 'Live demo (prototype "Live Demo")'],
  ['3-Way', /How matching works/, 'trace button (prototype "Inspect 3-way trace")'],
  ['Index', /Open the screen index/, 'index button'],
];

describe('pill cursor', () => {
  it('starts as the lens and morphs into the labelled pill over each data-cursor element', () => {
    mount();
    expect(cursor().getAttribute('data-kind')).toBe('lens');
    for (const [text, name] of MAP) {
      fireEvent.pointerOver(screen.getByRole('button', { name }));
      expect(cursor().getAttribute('data-kind')).toBe('pill');
      expect(label()).toBe(text);
    }
  });

  it('morphs back into the lens when the pointer moves off', () => {
    mount();
    fireEvent.pointerOver(screen.getByRole('button', { name: /Live demo/ }));
    expect(cursor().getAttribute('data-kind')).toBe('pill');
    fireEvent.pointerOver(screen.getByRole('heading', { level: 1 }));
    expect(cursor().getAttribute('data-kind')).toBe('lens');
  });

  it('also works from a child of the marked element (an icon inside the button)', () => {
    mount();
    const dots = screen.getByRole('button', { name: /Open the screen index/ }).firstElementChild;
    fireEvent.pointerOver(dots as Element);
    expect(label()).toBe('Index');
  });

  it('leaves the hotspots unmarked: they never turn the lens into a pill', () => {
    mount();
    const hotspots = screen.getByLabelText('Highlights');
    for (const b of within(hotspots).getAllByRole('button')) {
      expect(b.closest('[data-cursor]')).toBeNull();
      fireEvent.pointerOver(b);
      expect(cursor().getAttribute('data-kind')).toBe('lens');
    }
  });

  it('is decoration: aria-hidden, takes no clicks, and the native cursor is not hidden', () => {
    mount();
    expect(cursor().getAttribute('aria-hidden')).toBe('true');
    expect(cursor().className).toContain('pointer-events-none');
    expect(document.documentElement.style.cursor).toBe('');
    expect(document.body.className).not.toMatch(/cursor-none/);
  });

  it('every marked element has its own accessible name, and the name contains the pill label', () => {
    mount();
    const marked = [...document.querySelectorAll<HTMLElement>('[data-cursor]')];
    expect(marked.map((m) => m.dataset.cursor)).toEqual(MAP.map((m) => m[0]));
    for (const el of marked) {
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').toLowerCase();
      expect(name.trim()).not.toBe('');
      expect(name).toContain((el.dataset.cursor ?? '').toLowerCase());
    }
  });

  it('the screen index close button carries "Close"', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /Open the screen index/ }));
    const close = screen.getByRole('button', { name: /Close the screen index/ });
    fireEvent.pointerOver(close);
    expect(label()).toBe('Close');
    expect(cursor().getAttribute('data-kind')).toBe('pill');
  });

  it('prefers-reduced-motion: no cursor layer at all', () => {
    media((q) => q.includes('prefers-reduced-motion'));
    mount();
    expect(screen.queryByTestId('cursor')).toBeNull();
  });

  it('a coarse or hover-less pointer: no cursor layer at all', () => {
    media((q) => q.includes('pointer: coarse'));
    mount();
    expect(screen.queryByTestId('cursor')).toBeNull();
  });
});
