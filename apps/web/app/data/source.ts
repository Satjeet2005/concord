/**
 * Every data hook returns this shape. `isFixture` is true while the hook reads generator fixtures
 * instead of the API; the production build must contain none of them (test/prod-build.test.tsx).
 */
export type Loadable<T> =
  | { status: 'loading'; data: null; error: null; isFixture: boolean }
  | { status: 'ready'; data: T; error: null; isFixture: boolean }
  | { status: 'error'; data: null; error: Error; isFixture: boolean }
  /** The endpoint is not available yet (not frozen at T-24, or not implemented). Nothing is faked. */
  | { status: 'unavailable'; data: null; error: null; isFixture: boolean };

/**
 * The single switch. Statically false in a production build (`import.meta.env.DEV` is replaced by
 * `false`), so every `if (USE_FIXTURES)` branch, and the fixture module it imports, is removed.
 * In dev, set VITE_USE_API=1 to run the screens against a running API instead.
 */
export const USE_FIXTURES: boolean = import.meta.env.DEV && !import.meta.env.VITE_USE_API;

export const loading = (isFixture: boolean): Loadable<never> => ({
  status: 'loading',
  data: null,
  error: null,
  isFixture,
});
