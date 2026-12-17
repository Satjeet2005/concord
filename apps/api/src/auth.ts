import type { MiddlewareHandler } from 'hono';
import type { Env } from './env';
import { secretsEqual } from './security';

/** Machine routes (masters import, eval runs) take the `CI_TOKEN` secret as a bearer token. */
export const requireCiToken: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!(await secretsEqual(token, c.env.CI_TOKEN))) {
    return c.json(
      { error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required.' } },
      401,
    );
  }
  await next();
};
