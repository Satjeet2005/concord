import type { Role } from '@concord/contracts';
import type { Env } from '../../src/env';
import { sha256Hex } from '../../src/security';

export const TOKENS: Record<Role, string> = {
  clerk: 'clerk-token-for-tests-0001',
  manager: 'manager-token-for-tests-02',
  cfo: 'cfo-token-for-tests-000003',
};
export const CI = 'ci-token-for-tests';

/** Just enough KV for `get` and `put` with a TTL; `advance` moves its clock so expiry can be tested. */
export class FakeKv {
  private offset = 0;
  private readonly until = new Map<string, number>();
  constructor(readonly map: Map<string, string>) {}
  advance(ms: number) {
    this.offset += ms;
  }
  async get(key: string) {
    const end = this.until.get(key);
    if (end !== undefined && Date.now() + this.offset >= end) return null;
    return this.map.get(key) ?? null;
  }
  async put(key: string, value: string, opts?: { expirationTtl?: number }) {
    this.map.set(key, value);
    if (opts?.expirationTtl)
      this.until.set(key, Date.now() + this.offset + opts.expirationTtl * 1000);
  }
}

export interface Fakes {
  env: Env;
  workflowsCreated: Array<{ id: string; params: unknown }>;
  kv: FakeKv;
}

/** An Env on a real local D1, with fake KV, rate limiter and Workflow so tests never reach Cloudflare. */
export async function makeEnv(
  d1: D1Database,
  opts: { workflowFails?: string; limits?: unknown } = {},
): Promise<Fakes> {
  const kv = new Map<string, string>();
  for (const [role, token] of Object.entries(TOKENS)) {
    kv.set(`auth:token:${await sha256Hex(token)}`, JSON.stringify({ userId: `usr_${role}`, role }));
  }
  if (opts.limits) kv.set('config:limits', JSON.stringify(opts.limits));
  const fakeKv = new FakeKv(kv);
  const workflowsCreated: Fakes['workflowsCreated'] = [];
  const env = {
    DB: d1,
    CONFIG: fakeKv as unknown as KVNamespace,
    AI_GATEWAY_ID: 'x',
    HASH_PEPPER: 'pepper-for-tests',
    CI_TOKEN: CI,
    AI: {} as Ai,
    POLICY_INDEX: {} as VectorizeIndex,
    BATCH_AGENT: {} as unknown as Env['BATCH_AGENT'],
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
  return { env, workflowsCreated, kv: fakeKv };
}

/** Bytes that start like a PDF, `size` long in total. */
export function fakePdf(size: number, seed = 0): Uint8Array {
  const out = new Uint8Array(size);
  const head = new TextEncoder().encode('%PDF-1.4\n');
  out.set(head);
  for (let i = head.length; i < size; i++) out[i] = (i * 31 + seed) & 0xff;
  return out;
}
