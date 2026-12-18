import type { Role } from '@concord/contracts';
import type { MiddlewareHandler } from 'hono';
import type { Env } from './env';
import { problem } from './problem';
import { secretsEqual, sha256Hex } from './security';

/** Machine routes (masters import, eval runs) take the `CI_TOKEN` secret as a bearer token. */
export const requireCiToken: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!(await secretsEqual(token, c.env.CI_TOKEN))) {
    return problem(c, 401, 'UNAUTHORIZED', 'A valid bearer token is required.');
  }
  await next();
};

export interface AuthUser {
  userId: string;
  role: Role;
}
export type UserVars = { Bindings: Env; Variables: { user: AuthUser } };

/**
 * Signs a person in from `Authorization: Bearer <token>` (decision 0005). KV holds only the
 * SHA-256 of each token as the key, so the token itself is never stored or logged.
 */
export const requireUser: MiddlewareHandler<UserVars> = async (c, next) => {
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (token) {
    const raw = await c.env.CONFIG.get(`auth:token:${await sha256Hex(token)}`);
    if (raw) {
      try {
        const user = JSON.parse(raw) as AuthUser;
        if (user.userId && user.role) {
          c.set('user', user);
          return next();
        }
      } catch {
        // A damaged entry is the same as no entry: fall through to 401.
      }
    }
  }
  return problem(c, 401, 'UNAUTHORIZED', 'A valid bearer token is required.');
};
