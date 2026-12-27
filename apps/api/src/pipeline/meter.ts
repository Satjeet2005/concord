/**
 * Counts subrequests so the Free-plan limits (50 external, 1,000 Cloudflare-service per Workflow
 * instance) are measured, not guessed (decision 0035). External is `fetch`; service is D1, KV,
 * Workers AI, Vectorize and the progress calls to the BatchAgent. Counts are best-effort: a
 * binding call counts once whether it succeeds or fails.
 */
export class SubrequestMeter {
  external = 0;
  service = 0;
  private mark = { external: 0, service: 0 };

  /** Counts since the last `lap()`, then starts a new lap. */
  lap(): { external: number; service: number } {
    const d = {
      external: this.external - this.mark.external,
      service: this.service - this.mark.service,
    };
    this.mark = { external: this.external, service: this.service };
    return d;
  }
}

/** Per-step design budget (decision 0035) and per-instance budgets. */
export const BUDGET = { stepTotal: 40, instanceExternal: 40, instanceService: 800 } as const;

const D1_RUN = new Set(['first', 'all', 'run', 'raw']);

function d1Statement(stmt: D1PreparedStatement, m: SubrequestMeter): D1PreparedStatement {
  return new Proxy(stmt, {
    get(t, k, r) {
      const v = Reflect.get(t, k, r);
      if (typeof v !== 'function') return v;
      if (k === 'bind') return (...a: unknown[]) => d1Statement(v.apply(t, a), m);
      if (typeof k === 'string' && D1_RUN.has(k)) {
        return (...a: unknown[]) => {
          m.service++;
          return v.apply(t, a);
        };
      }
      return v.bind(t);
    },
  });
}

export function meterD1(db: D1Database, m: SubrequestMeter): D1Database {
  return new Proxy(db, {
    get(t, k, r) {
      const v = Reflect.get(t, k, r);
      if (typeof v !== 'function') return v;
      if (k === 'prepare') return (q: string) => d1Statement(t.prepare(q), m);
      if (k === 'batch' || k === 'exec') {
        return (...a: unknown[]) => {
          m.service++;
          return v.apply(t, a);
        };
      }
      return v.bind(t);
    },
  });
}

/** KV, Workers AI, Vectorize: every method call is one service subrequest. */
export function meterService<T extends object>(binding: T, m: SubrequestMeter): T {
  return new Proxy(binding, {
    get(t, k, r) {
      const v = Reflect.get(t, k, r);
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => {
        m.service++;
        return v.apply(t, a);
      };
    },
  });
}

export function meterFetch(m: SubrequestMeter, base: typeof fetch = fetch): typeof fetch {
  return ((input, init) => {
    m.external++;
    return base(input, init);
  }) as typeof fetch;
}
