import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { resetSampleForTests } from '../app/lib/sampleStore';

afterEach(() => {
  cleanup();
  resetSampleForTests();
});

// jsdom has no matchMedia or ResizeObserver; motion and a few components look for them.
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom has no ResizeObserver; components that fit to a container only need it not to throw.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
