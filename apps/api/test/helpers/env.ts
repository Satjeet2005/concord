import type { Role } from '@concord/contracts';
import type { Env } from '../../src/env';
import { sha256Hex } from '../../src/security';

export const TOKENS: Record<Role, string> = {
  clerk: 'clerk-token-for-tests-0001',
  manager: 'manager-token-for-tests-02',
  cfo: 'cfo-token-for-tests-000003',
};
export const CI = 'ci-token-for-tests';

/** Just enough KV for `get`. */
class FakeKv {
  constructor(readonly map: Map<string, string>) {}
  async get(key: string) {
    return this.map.get(key) ?? null;
  }
}

export interface Fakes {
  env: Env;
  workflowsCreated: Array<{ id: string; params: unknown }>;
  limitCalls: string[];
}

/** An Env on a real local D1, with fake KV, rate limiter and Workflow so tests never reach Cloudflare. */
export async function makeEnv(
  d1: D1Database,
  opts: { limit?: number; workflowFails?: string } = {},
): Promise<Fakes> {
  const kv = new Map<string, string>();
  for (const [role, token] of Object.entries(TOKENS)) {
    kv.set(`auth:token:${await sha256Hex(token)}`, JSON.stringify({ userId: `usr_${role}`, role }));
  }
  const workflowsCreated: Fakes['workflowsCreated'] = [];
  const limitCalls: string[] = [];
  const limit = opts.limit ?? 10;
  const env = {
    DB: d1,
    CONFIG: new FakeKv(kv) as unknown as KVNamespace,
    AI_GATEWAY_ID: 'x',
    HASH_PEPPER: 'pepper-for-tests',
    CI_TOKEN: CI,
    RATE_LIMITER: {
      limit: async ({ key }: { key: string }) => {
        limitCalls.push(key);
        return { success: limitCalls.length <= limit };
      },
    } as unknown as RateLimit,
    RECONCILE: {
      create: async (o: { id: string; params: unknown }) => {
        if (opts.workflowFails) throw new Error(opts.workflowFails);
        if (workflowsCreated.some((w) => w.id === o.id)) {
          throw new Error('instance.already_exists');
        }
        workflowsCreated.push(o);
        return { id: o.id };
      },
    } as unknown as Workflow,
  } satisfies Env;
  return { env, workflowsCreated, limitCalls };
}

/** Bytes that start like a PDF, `size` long in total. */
export function fakePdf(size: number, seed = 0): Uint8Array {
  const out = new Uint8Array(size);
  const head = new TextEncoder().encode('%PDF-1.4\n');
  out.set(head);
  for (let i = head.length; i < size; i++) out[i] = (i * 31 + seed) & 0xff;
  return out;
}
