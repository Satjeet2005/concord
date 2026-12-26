import { hc } from 'hono/client';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { AppType } from '../src/app';

// The typed client must see every route; a route that falls back to `unknown` fails tsc here.
describe('typed client', () => {
  it('exposes the registered routes', () => {
    const client = hc<AppType>('http://localhost');
    expectTypeOf(client.v1.health.$get).toBeFunction();
    expectTypeOf(client.v1.batches.$post).toBeFunction();
    expectTypeOf(client.v1.batches[':id'].$get).toBeFunction();
    expectTypeOf(client.v1.masters.import.$post).toBeFunction();
    expect(typeof client.v1.health.$url).toBe('function');
  });
});
