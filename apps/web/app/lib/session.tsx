import { ROLE_ORDER } from '@concord/contracts';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useToast } from '../components/ui/Toast';
import { type ApiClient, createApi } from './api';
import { useStoredBatchId, useVisitorToken } from './batch';
import { createEndpoints, type Endpoints } from './endpoints';
import { describeApiError } from './http';
import type { Role } from './types';

type Tokens = Partial<Record<Role, string>>;

type Session = {
  role: Role;
  setRole: (r: Role) => void;
  /** True when a bearer token is held for the current role, or a visitor token for the current batch. */
  hasToken: boolean;
  /**
   * True when requests carry the current sample batch's visitor token (decision 0048) because no
   * role token is held: the role switcher then only names the role (`X-Concord-Role`).
   */
  visitor: boolean;
  /** Setup controls are shown: `?admin=1` (kept for the tab) or a role token is held. */
  admin: boolean;
  /** The bearer token requests use now: the role's own, else the current batch's visitor token. */
  authToken: () => string | null;
  setToken: (r: Role, token: string) => void;
  tokenFor: (r: Role) => string | null;
  baseUrl: string;
  wsBaseUrl: string;
  api: ApiClient;
  endpoints: Endpoints;
  /** Shows the right toast for an API failure (403, 409, 413 and the rest) and returns the message. */
  reportError: (err: unknown) => string;
};

const Ctx = createContext<Session | null>(null);
const STORE = 'concord.session.v1';

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession needs a <SessionProvider>');
  return s;
}

/**
 * Where the API is. A production build is served by the same origin as the API. In dev the default is
 * a local Worker; `VITE_API_BASE_URL=same-origin` uses the page's origin, which the Vite dev proxy
 * (see vite.config.ts) forwards to a deployed API.
 */
function apiBase(): string {
  const v = import.meta.env.VITE_API_BASE_URL;
  if (v && v !== 'same-origin') return v;
  if (v === 'same-origin' || !import.meta.env.DEV) return window.location.origin;
  return 'http://localhost:8787';
}

function envTokens(): Tokens {
  const e = import.meta.env;
  const t: Tokens = {};
  if (e.VITE_TOKEN_CLERK) t.clerk = e.VITE_TOKEN_CLERK;
  if (e.VITE_TOKEN_MANAGER) t.manager = e.VITE_TOKEN_MANAGER;
  if (e.VITE_TOKEN_CFO) t.cfo = e.VITE_TOKEN_CFO;
  return t;
}

const ADMIN_KEY = 'concord.admin';

/**
 * Admin mode keeps the setup controls (token paste, "no token" labels, PDF upload): `?admin=1` in the
 * URL, remembered for the tab. A role token held in storage or the environment counts too. Everyone
 * else is a visitor: the sample batch and its visitor token, nothing to set up.
 */
function adminFlag(storage: Storage | null): boolean {
  try {
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('admin') === '1'
    ) {
      storage?.setItem(ADMIN_KEY, '1');
      return true;
    }
    return storage?.getItem(ADMIN_KEY) === '1';
  } catch {
    return false;
  }
}

function load(storage: Storage | null, flag: boolean): { role: Role; tokens: Tokens } {
  const tokens = envTokens();
  // A visitor starts as Manager: Clerk would block most of what a reviewer wants to try.
  const base = {
    role: (flag || Object.keys(tokens).length > 0 ? 'clerk' : 'manager') as Role,
    tokens,
  };
  try {
    const raw = storage?.getItem(STORE);
    if (!raw) return base;
    const saved = JSON.parse(raw) as { role?: Role; tokens?: Tokens };
    return {
      role: saved.role && ROLE_ORDER.includes(saved.role) ? saved.role : base.role,
      tokens: { ...saved.tokens, ...base.tokens },
    };
  } catch {
    return base;
  }
}

/**
 * Holds the demo role and its bearer token (decision 0005). Tokens come from VITE_TOKEN_* or are
 * pasted once into the role switcher; they live in sessionStorage, so they end with the tab.
 */
export function SessionProvider({
  children,
  baseUrl = apiBase(),
  storage = typeof sessionStorage === 'undefined' ? null : sessionStorage,
}: {
  children: ReactNode;
  baseUrl?: string;
  storage?: Storage | null;
}) {
  const [adminOn] = useState(() => adminFlag(storage));
  const [{ role, tokens }, setState] = useState(() => load(storage, adminOn));
  const { toast } = useToast();
  const currentBatch = useStoredBatchId();
  const visitorToken = useVisitorToken(currentBatch);

  const persist = useCallback(
    (next: { role: Role; tokens: Tokens }) => {
      setState(next);
      try {
        storage?.setItem(STORE, JSON.stringify(next));
      } catch {
        // Storage full or blocked: the session still works for this page load.
      }
    },
    [storage],
  );

  const value = useMemo<Session>(() => {
    const tokenFor = (r: Role) => tokens[r] ?? null;
    // A role token wins; the visitor token is for the sample batch the screens show, and nothing else.
    const asVisitor = tokenFor(role) === null && visitorToken !== null;
    const getToken = () => tokenFor(role) ?? visitorToken;
    const getExtraHeaders = (): Record<string, string> =>
      asVisitor ? { 'X-Concord-Role': role } : {};
    return {
      role,
      setRole: (r) => persist({ role: r, tokens }),
      hasToken: tokenFor(role) !== null || asVisitor,
      visitor: asVisitor,
      admin: adminOn || Object.keys(tokens).length > 0,
      authToken: getToken,
      setToken: (r, token) => persist({ role, tokens: { ...tokens, [r]: token.trim() } }),
      tokenFor,
      baseUrl,
      wsBaseUrl: baseUrl.replace(/^http/, 'ws'),
      api: createApi(baseUrl, getToken, undefined, getExtraHeaders),
      endpoints: createEndpoints({ baseUrl, getToken, getExtraHeaders }),
      reportError: (err) => {
        const message = describeApiError(err, role);
        toast(message, 'error');
        return message;
      },
    };
  }, [role, tokens, baseUrl, persist, toast, visitorToken, adminOn]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
