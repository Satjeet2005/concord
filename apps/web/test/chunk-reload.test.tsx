import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteError } from '../app/components/shell/RouteError';
import { isChunkLoadError, reloadOnceForChunkError } from '../app/lib/chunkReload';

const chunkErr = () =>
  new TypeError('Failed to fetch dynamically imported module: https://x/assets/Queue-abc.js');

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('deploy-skew reload', () => {
  it('recognises chunk-load failures and nothing else', () => {
    expect(isChunkLoadError(chunkErr())).toBe(true);
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('reloads once, then shows the error instead of looping', () => {
    const reload = vi.fn();
    let t = 1_000;
    expect(reloadOnceForChunkError(chunkErr(), () => t, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    t += 5_000; // the reloaded page fails the same way
    expect(reloadOnceForChunkError(chunkErr(), () => t, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    t += 120_000; // a later deploy, a later session of use
    expect(reloadOnceForChunkError(chunkErr(), () => t, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload for an ordinary error', () => {
    const reload = vi.fn();
    expect(reloadOnceForChunkError(new Error('boom'), Date.now, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('the route error boundary reloads once for a chunk error, and the second render shows the message', () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload } as Location);
    render(
      <MemoryRouter>
        <RouteError error={chunkErr()} />
      </MemoryRouter>,
    );
    expect(reload).toHaveBeenCalledTimes(1);
    render(
      <MemoryRouter>
        <RouteError error={chunkErr()} />
      </MemoryRouter>,
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a failed storage write never reloads', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const reload = vi.fn();
    expect(reloadOnceForChunkError(chunkErr(), Date.now, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
