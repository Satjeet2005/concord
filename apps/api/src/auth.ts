import type { Role } from '@concord/contracts';
import type { MiddlewareHandler } from 'hono';
import type { Env } from './env';
import { consume, loadLimits } from './limits';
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

/** Whether the request carries the CI token. Unlike `requireCiToken` it never refuses: any other bearer is just not CI. */
export async function hasCiToken(c: {
  req: { header(name: string): string | undefined };
  env: Env;
}): Promise<boolean> {
  const header = c.req.header('authorization') ?? '';
  return header.startsWith('Bearer ') && (await secretsEqual(header.slice(7), c.env.CI_TOKEN));
}

export interface AuthUser {
  userId: string;
  role: Role;
  /** Set on a visitor token only: the one sample batch it may read and decide on (decision 0048). */
  batchId?: string;
  /** Hash of the token, the key of its per-token request limit. Never the token itself. */
  tokenKey?: string;
  /** Set by the showcase mount only, never from a request: a tokenless reader of the showcase batch (decision 0054). */
  showcase?: true;
}
export type UserVars = { Bindings: Env; Variables: { user: AuthUser } };

/**
 * Signs a person in from `Authorization: Bearer <token>` (decision 0005). KV holds only the
 * SHA-256 of each token as the key, so the token itself is never stored or logged.
 */
/** The signed-in person for a bearer token, or null. Shared by the REST routes and the agent WebSocket. */
export async function userForToken(env: Env, token: string): Promise<AuthUser | null> {
  if (!token) return null;
  const hashed = await sha256Hex(token);
  const raw = await env.CONFIG.get(`auth:token:${hashed}`);
  if (!raw) return null;
  try {
    const user = JSON.parse(raw) as AuthUser;
    if (!user.userId || !user.role) return null;
    return typeof user.batchId === 'string' ? { ...user, tokenKey: hashed.slice(0, 24) } : user;
  } catch {
    // A damaged entry is the same as no entry.
    return null;
  }
}

const bearer = (header: string): string =>
  header.startsWith('Bearer ') ? header.slice(7).trim() : '';

/** A visitor token lasts as long as the sample batch it belongs to (the cleanup cron deletes both). */
export const VISITOR_TTL_SECONDS = 24 * 60 * 60;

/**
 * Issues the read-and-decide token that `POST /v1/batches/sample` hands back (decision 0048). It is
 * random, only its hash is stored, and it is bound to one batch id.
 */
export async function issueVisitorToken(env: Env, batchId: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = `vis_${btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')}`;
  await env.CONFIG.put(
    `auth:token:${await sha256Hex(token)}`,
    JSON.stringify({ userId: 'visitor', role: 'clerk', batchId }),
    { expirationTtl: VISITOR_TTL_SECONDS },
  );
  return token;
}

/** Same as `requireUser` but a visitor token is turned away: every route that is not listed for visitors. */
export const requireUser: MiddlewareHandler<UserVars> = async (c, next) => {
  if (c.get('user')?.showcase) {
    return problem(c, 403, 'FORBIDDEN_ROLE', 'The showcase is read-only.');
  }
  const user = await userForToken(c.env, bearer(c.req.header('authorization') ?? ''));
  if (!user) return problem(c, 401, 'UNAUTHORIZED', 'A valid bearer token is required.');
  if (user.batchId) {
    return problem(c, 403, 'FORBIDDEN_ROLE', 'A visitor token cannot use this route.');
  }
  c.set('user', user);
  return next();
};

const ROLES: readonly string[] = ['clerk', 'manager', 'cfo'];

/**
 * For the routes a visitor may use. A normal token passes as before. A visitor token passes when the
 * batch it is bound to is still a sample batch, within its per-minute limit; it acts as the role named
 * in `X-Concord-Role` (default clerk). Core's role rules apply to that role as to anyone.
 */
export const requireUserOrVisitor: MiddlewareHandler<UserVars> = async (c, next) => {
  // The showcase mount has already decided who this is (no token, one batch, GET only).
  if (c.get('user')?.showcase) return next();
  const user = await userForToken(c.env, bearer(c.req.header('authorization') ?? ''));
  if (!user) return problem(c, 401, 'UNAUTHORIZED', 'A valid bearer token is required.');
  if (!user.batchId) {
    c.set('user', user);
    return next();
  }
  const [b] = await c.env.DB.prepare('SELECT source FROM batches WHERE id = ?1')
    .bind(user.batchId)
    .all<{ source: string }>()
    .then((r) => r.results);
  if (b?.source !== 'sample') {
    return problem(c, 401, 'UNAUTHORIZED', 'This visitor token is no longer valid.');
  }
  const limits = await loadLimits(c.env.CONFIG);
  const now = Date.now();
  const fits = await consume(
    c.env.DB,
    `visitor:${user.tokenKey ?? ''}`,
    new Date(now).toISOString().slice(0, 16),
    limits.visitor.perTokenPerMinute,
    now,
  );
  if (!fits) {
    return problem(
      c,
      429,
      'RATE_LIMITED',
      'Too many requests; try again in a minute.',
      { scope: 'token' },
      { 'retry-after': '60' },
    );
  }
  const asked = c.req.header('x-concord-role');
  if (asked !== undefined && !ROLES.includes(asked)) {
    return problem(c, 400, 'VALIDATION_FAILED', 'X-Concord-Role is clerk, manager or cfo.');
  }
  c.set('user', {
    ...user,
    userId: `visitor-${asked ?? 'clerk'}`,
    role: (asked ?? 'clerk') as Role,
  });
  return next();
};

/** True when the signed-in person may touch this batch: anyone but a visitor, or a visitor on its own batch. */
export const inScope = (user: AuthUser, batchId: string | null | undefined): boolean =>
  !user.batchId || user.batchId === batchId;

/** Whether a visitor token may open the agent socket at `pathname` (`/agents/batch-agent/{batchId}`). */
export async function visitorMaySocket(
  env: Env,
  user: AuthUser,
  pathname: string,
): Promise<boolean> {
  const name = decodeURIComponent(pathname.split('/').pop() ?? '');
  if (!user.batchId || name !== user.batchId) return false;
  const row = await env.DB.prepare('SELECT source FROM batches WHERE id = ?1')
    .bind(user.batchId)
    .first<{ source: string }>();
  return row?.source === 'sample';
}
