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
/** The signed-in person for a bearer token, or null. Shared by the REST routes and the agent WebSocket. */
export async function userForToken(env: Env, token: string): Promise<AuthUser | null> {
  if (!token) return null;
  const raw = await env.CONFIG.get(`auth:token:${await sha256Hex(token)}`);
  if (!raw) return null;
  try {
    const user = JSON.parse(raw) as AuthUser;
    return user.userId && user.role ? user : null;
  } catch {
    // A damaged entry is the same as no entry.
    return null;
  }
}

export const requireUser: MiddlewareHandler<UserVars> = async (c, next) => {
  const header = c.req.header('authorization') ?? '';
  const user = await userForToken(
    c.env,
    header.startsWith('Bearer ') ? header.slice(7).trim() : '',
  );
  if (user) {
    c.set('user', user);
    return next();
  }
  return problem(c, 401, 'UNAUTHORIZED', 'A valid bearer token is required.');
};
