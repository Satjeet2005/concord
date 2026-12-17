import { PolicyConfig } from '@concord/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import policyJson from '../config/policy/ap_policy.json';
import { sha256Hex } from '../src/security';
import { buildAuthSeed, usersSql } from '../src/seed/auth';
import { openDb } from './helpers/d1';

const policy = PolicyConfig.parse(policyJson);
const TOKENS = {
  clerk: 'clerk-token-aaaaaaaaaaaa',
  manager: 'manager-token-bbbbbbbbbb',
  cfo: 'cfo-token-cccccccccccccc',
};

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

describe('auth seed', () => {
  it('creates a clerk, a manager and a CFO whose limits come from the policy', async () => {
    const { users } = await buildAuthSeed(policy, TOKENS);
    expect(users.map((u) => [u.role, u.approvalLimitPaise])).toEqual([
      ['clerk', 10_000_000],
      ['manager', 100_000_000],
      ['cfo', null],
    ]);
    expect(new Set(users.map((u) => u.id)).size).toBe(3);
    // Ids are deterministic, so re-seeding updates the same rows.
    expect((await buildAuthSeed(policy, TOKENS)).users).toEqual(users);
  });

  it('follows the policy: a changed tier limit changes the seeded limit', async () => {
    const changed = structuredClone(policy);
    const clerk = changed.approvalMatrix.tiers[0];
    if (!clerk) throw new Error('no tier');
    clerk.maxPaise = 5_000_000;
    expect((await buildAuthSeed(changed, TOKENS)).users[0]?.approvalLimitPaise).toBe(5_000_000);
  });

  it('keys KV by the SHA-256 of the token and never stores a token', async () => {
    const { users, kv } = await buildAuthSeed(policy, TOKENS);
    expect(kv).toHaveLength(3);
    for (const [i, role] of (['clerk', 'manager', 'cfo'] as const).entries()) {
      const entry = kv[i];
      expect(entry?.key).toBe(`auth:token:${await sha256Hex(TOKENS[role])}`);
      expect(JSON.parse(entry?.value ?? '{}')).toEqual({ userId: users[i]?.id, role });
    }
    const everything = JSON.stringify({ users, kv, sql: usersSql(users) });
    for (const token of Object.values(TOKENS)) expect(everything).not.toContain(token);
  });

  it('refuses a missing, short or shared token without echoing any token value', async () => {
    const attempts: Array<Record<'clerk' | 'manager' | 'cfo', string>> = [
      { ...TOKENS, cfo: '' },
      { ...TOKENS, manager: 'x1y2' },
      { ...TOKENS, cfo: TOKENS.clerk },
    ];
    for (const bad of attempts) {
      const err = await buildAuthSeed(policy, bad).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      for (const token of [...Object.values(TOKENS), ...Object.values(bad)]) {
        if (token) expect((err as Error).message).not.toContain(token);
      }
    }
  });

  it('writes the users to D1 idempotently, with a NULL limit for the CFO', async () => {
    const { users } = await buildAuthSeed(policy, TOKENS);
    await t.d1.exec(usersSql(users).replaceAll('\n', ' '));
    await t.d1.exec(usersSql(users).replaceAll('\n', ' '));
    const rows = await t.d1
      .prepare('SELECT role, approval_limit_paise AS lim FROM users ORDER BY approval_limit_paise')
      .all<{ role: string; lim: number | null }>();
    expect(rows.results).toEqual([
      { role: 'cfo', lim: null },
      { role: 'clerk', lim: 10_000_000 },
      { role: 'manager', lim: 100_000_000 },
    ]);
  });

  it('quotes names safely', () => {
    const sql = usersSql([{ id: 'u', name: "O'Brien", role: 'clerk', approvalLimitPaise: 1 }]);
    expect(sql).toContain("'O''Brien'");
  });
});
