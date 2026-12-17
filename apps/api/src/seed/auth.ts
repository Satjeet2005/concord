import { type PolicyConfig, ROLE_ORDER, type Role } from '@concord/contracts';
import { detId } from '../db/ids';
import { sha256Hex } from '../security';

export interface SeedUser {
  id: string;
  name: string;
  role: Role;
  /** Highest invoice total this user may approve, from the policy's approval matrix. null = no limit. */
  approvalLimitPaise: number | null;
}

export interface KvEntry {
  key: string;
  value: string;
}

export const DEMO_NAMES: Record<Role, string> = {
  clerk: 'Demo Clerk',
  manager: 'Demo Manager',
  cfo: 'Demo CFO',
};

export const MIN_TOKEN_LENGTH = 16;

/**
 * The seeded users and the KV entries that let their bearer tokens sign in (decision 0005).
 * Approval limits come from `ap_policy.json`, the single source of truth. KV holds only the SHA-256
 * of each token as the key, so a token itself is never stored. The returned data contains no token.
 */
export async function buildAuthSeed(
  policy: PolicyConfig,
  tokens: Record<Role, string>,
): Promise<{ users: SeedUser[]; kv: KvEntry[] }> {
  // Error messages name the role only, never the value.
  for (const role of ROLE_ORDER) {
    const token = tokens[role];
    if (!token || token.length < MIN_TOKEN_LENGTH) {
      throw new Error(
        `The ${role} token is missing or shorter than ${MIN_TOKEN_LENGTH} characters.`,
      );
    }
  }
  if (new Set(ROLE_ORDER.map((r) => tokens[r])).size !== ROLE_ORDER.length) {
    throw new Error('Each role needs its own token; two roles share one.');
  }
  const users: SeedUser[] = [];
  const kv: KvEntry[] = [];
  for (const role of ROLE_ORDER) {
    const tier = policy.approvalMatrix.tiers.find((t) => t.role === role);
    if (!tier) throw new Error(`The policy has no approval tier for ${role}.`);
    const id = await detId('usr', role);
    users.push({ id, name: DEMO_NAMES[role], role, approvalLimitPaise: tier.maxPaise });
    kv.push({
      key: `auth:token:${await sha256Hex(tokens[role])}`,
      value: JSON.stringify({ userId: id, role }),
    });
  }
  return { users, kv };
}

const quote = (s: string): string => `'${s.replaceAll("'", "''")}'`;

/** An idempotent SQL upsert of the seeded users, for `wrangler d1 execute --file`. */
export function usersSql(users: SeedUser[]): string {
  return users
    .map(
      (u) =>
        `INSERT INTO users (id, name, role, approval_limit_paise) VALUES (${quote(u.id)}, ${quote(u.name)}, ${quote(u.role)}, ${u.approvalLimitPaise ?? 'NULL'}) ` +
        `ON CONFLICT (id) DO UPDATE SET name = excluded.name, role = excluded.role, approval_limit_paise = excluded.approval_limit_paise;`,
    )
    .join('\n');
}
