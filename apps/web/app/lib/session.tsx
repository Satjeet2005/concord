import { ROLE_ORDER } from '@concord/contracts';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useToast } from '../components/ui/Toast';
import { type ApiClient, createApi } from './api';
import { createEndpoints, type Endpoints } from './endpoints';
import { describeApiError } from './http';
import type { Role } from './types';

type Tokens = Partial<Record<Role, string>>;

type Session = {
  role: Role;
  setRole: (r: Role) => void;
  /** True when a bearer token is held for the current role. */
  hasToken: boolean;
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

function load(storage: Storage | null): { role: Role; tokens: Tokens } {
  const base = { role: 'clerk' as Role, tokens: envTokens() };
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
  const [{ role, tokens }, setState] = useState(() => load(storage));
  const { toast } = useToast();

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
    const getToken = () => tokenFor(role);
    return {
      role,
      setRole: (r) => persist({ role: r, tokens }),
      hasToken: tokenFor(role) !== null,
      setToken: (r, token) => persist({ role, tokens: { ...tokens, [r]: token.trim() } }),
      tokenFor,
      baseUrl,
      wsBaseUrl: baseUrl.replace(/^http/, 'ws'),
      api: createApi(baseUrl, getToken),
      endpoints: createEndpoints({ baseUrl, getToken }),
      reportError: (err) => {
        const message = describeApiError(err, role);
        toast(message, 'error');
        return message;
      },
    };
  }, [role, tokens, baseUrl, persist, toast]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
