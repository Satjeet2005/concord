import { useContext } from 'react';
import { PrefetchPageLinks, UNSAFE_FrameworkContext } from 'react-router';

/**
 * Every "run the sample batch" click goes to /live in the same tick, but a route change waits for the
 * route's code. Preloading it while the page idles keeps that wait out of the click. Only in the
 * real app: a bare data router (tests, the gallery) has no framework context to preload from.
 */
export function PreloadLive() {
  const framework = useContext(UNSAFE_FrameworkContext);
  return framework ? <PrefetchPageLinks page="/live" /> : null;
}
