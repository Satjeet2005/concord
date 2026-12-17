import { z } from 'zod';

/** A policy clause id such as `AP-4.2`: section 4, clause 2 of ap_policy.md. */
export const ClauseId = z.string().regex(/^AP-\d+\.\d+$/, 'expected a clause id like AP-4.2');

export const Role = z.enum(['clerk', 'manager', 'cfo']);
export type Role = z.infer<typeof Role>;
/** Lowest to highest. A role can do everything the roles before it can. */
export const ROLE_ORDER: readonly Role[] = ['clerk', 'manager', 'cfo'];

/** A policy value plus the clause it comes from, so a rule-based exception can cite its clause. */
const rule = <T extends z.ZodType>(value: T) => z.strictObject({ value, source: ClauseId });

const Tier = z.strictObject({
  role: Role,
  /** Highest invoice total (paise) this role may approve; null means no limit. */
  maxPaise: z.number().int().positive().nullable(),
});

/**
 * `ap_policy.json`, stored in KV as `config:policy`. The same policy as `ap_policy.md`; every rule
 * names its clause. Money is integer paise, quantities integer milli-units.
 */
export const PolicyConfig = z.strictObject({
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD'),
  /** Percent either side of the PO unit price. */
  priceTolerancePct: rule(z.number().nonnegative()),
  qtyOverReceivedMilli: rule(z.number().int().nonnegative()),
  taxRoundingPaise: rule(z.number().int().nonnegative()),
  duplicateWindowDays: rule(z.number().int().positive()),
  /** How long an invoice whose only exception is NO_RECEIPT waits for its goods receipt. */
  receiptHoldDays: rule(z.number().int().positive()),
  approvalMatrix: z
    .strictObject({ source: ClauseId, tiers: z.array(Tier).min(1) })
    .superRefine((m, ctx) => {
      const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['tiers'], message });
      let prevRank = -1;
      let prevMax = 0;
      for (const [i, t] of m.tiers.entries()) {
        const rank = ROLE_ORDER.indexOf(t.role);
        if (rank <= prevRank) issue('tiers must run clerk, manager, cfo with no repeats');
        prevRank = rank;
        const last = i === m.tiers.length - 1;
        if (last && t.maxPaise !== null) issue('the last tier must have no limit (null)');
        if (!last && t.maxPaise === null) issue('only the last tier may have no limit');
        if (t.maxPaise !== null) {
          if (t.maxPaise <= prevMax) issue('limits must rise from tier to tier');
          prevMax = t.maxPaise;
        }
      }
    }),
  bankChangeMinRole: rule(Role),
  /** Invoices below this total are approved without a person. 0 turns auto-approval off. */
  autoApproveBelowPaise: rule(z.number().int().nonnegative()),
});
export type PolicyConfig = z.infer<typeof PolicyConfig>;

/** Every clause id the policy cites, once each, in the order the rules appear in the policy. */
export function policySources(p: PolicyConfig): string[] {
  const all = [
    p.priceTolerancePct.source,
    p.qtyOverReceivedMilli.source,
    p.taxRoundingPaise.source,
    p.duplicateWindowDays.source,
    p.receiptHoldDays.source,
    p.approvalMatrix.source,
    p.bankChangeMinRole.source,
    p.autoApproveBelowPaise.source,
  ];
  return [...new Set(all)].sort((a, b) => {
    const [as = 0, ac = 0] = a.slice(3).split('.').map(Number);
    const [bs = 0, bc = 0] = b.slice(3).split('.').map(Number);
    return as - bs || ac - bc;
  });
}
