import { describe, expect, it } from 'vitest';
import { app } from '../src/app';

describe('GET /v1/health', () => {
  it('returns 200 with status ok', async () => {
    const res = await app.request('/v1/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('does not expose unknown routes', async () => {
    const res = await app.request('/v1/nope');
    expect(res.status).toBe(404);
  });
});
