/**
 * Routing: a deterministic function of the exceptions, the amount and the policy (PRD "Routing").
 * Pure. It never reads the clock: the caller passes `asOf`, a Pacific calendar date (YYYY-MM-DD).
 */

export type Role = 'clerk' | 'manager' | 'cfo';
/** Lowest to highest. Matches `ROLE_ORDER` in `@concord/contracts`; a test in apps/api keeps them equal. */
export const ROLE_ORDER: readonly Role[] = ['clerk', 'manager', 'cfo'];

/** The part of the policy JSON that routing reads. `PolicyConfig` satisfies it structurally. */
export type RoutePolicy = {
  readonly approvalMatrix: {
    readonly tiers: ReadonlyArray<{ readonly role: Role; readonly maxPaise: number | null }>;
  };
  readonly bankChangeMinRole: { readonly value: Role };
  readonly autoApproveBelowPaise: { readonly value: number };
  readonly receiptHoldDays: { readonly value: number };
};

export type ExceptionView = {
  readonly code: string;
  readonly severity: 'block' | 'review';
  /** Only `open` exceptions drive the role, the hold and the amount at risk. Defaults to open. */
  readonly status?: 'open' | 'resolved' | 'waived';
  readonly amountAtRiskPaise?: number;
};

export type InvoiceView = {
  readonly totalPaise: number;
  /** Set when the pipeline could not process the invoice at all. */
  readonly failedReason: string | null;
  /** Pacific date the invoice was received; the receipt hold counts from it. */
  readonly receivedOn: string;
  /**
   * A document of this invoice's vendor failed in the same batch and is not resolved: an invoice
   * that would otherwise go `ready` or `approved` is held until it is (decision 0045).
   */
  readonly awaitingDocument?: boolean;
};

export type Route =
  | { readonly status: 'failed'; readonly requiredRole: null }
  | { readonly status: 'approved'; readonly requiredRole: null; readonly actor: 'system:policy' }
  | { readonly status: 'ready'; readonly requiredRole: Role }
  | { readonly status: 'on_hold'; readonly requiredRole: Role; readonly holdExpiresOn: string }
  /** Held for a failed document of its vendor in the batch: no expiry, it clears when routing finds none. */
  | { readonly status: 'on_hold'; readonly requiredRole: Role; readonly awaitingDocument: true }
  | {
      readonly status: 'exception';
      readonly requiredRole: Role;
      /** Present when the invoice would be on hold but its receipt hold has run out. */
      readonly holdExpired?: true;
      readonly holdExpiredOn?: string;
    };

export function maxRole(a: Role, b: Role): Role {
  return ROLE_ORDER.indexOf(a) >= ROLE_ORDER.indexOf(b) ? a : b;
}

/** The lowest role whose limit covers the total (a limit is inclusive). */
export function tierFor(totalPaise: number, tiers: RoutePolicy['approvalMatrix']['tiers']): Role {
  for (const t of tiers) {
    if (t.maxPaise === null || totalPaise <= t.maxPaise) return t.role;
  }
  return tiers[tiers.length - 1]?.role ?? 'cfo';
}

const dayNumber = (iso: string): number => {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

/** `YYYY-MM-DD` plus a whole number of days. Calendar arithmetic only; no clock. */
export function addDays(iso: string, days: number): string {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const isOpen = (e: ExceptionView): boolean => (e.status ?? 'open') === 'open';

/**
 * Invoice amount at risk: the smaller of the invoice total and the sum of its open exceptions'
 * amounts. The review queue sorts on it.
 */
export function amountAtRisk(totalPaise: number, exceptions: readonly ExceptionView[]): number {
  const sum = exceptions.filter(isOpen).reduce((n, e) => n + (e.amountAtRiskPaise ?? 0), 0);
  return Math.min(totalPaise, sum);
}

/**
 * Status and required role. Every exception, open or not, keeps an invoice out of `ready` and
 * `approved`, so a waiver never makes an invoice touchless; only open exceptions raise the role.
 * An invoice whose only open exception is `NO_RECEIPT` is on hold for `receiptHoldDays` from the
 * day it was received; after that it is an exception for a person.
 */
export function route(
  inv: InvoiceView,
  exceptions: readonly ExceptionView[],
  policy: RoutePolicy,
  asOf: string,
): Route {
  if (inv.failedReason !== null) return { status: 'failed', requiredRole: null };

  const tier = tierFor(inv.totalPaise, policy.approvalMatrix.tiers);
  const open = exceptions.filter(isOpen);

  if (open.length > 0 && open.every((e) => e.code === 'NO_RECEIPT')) {
    const holdExpiresOn = addDays(inv.receivedOn, policy.receiptHoldDays.value);
    if (dayNumber(asOf) <= dayNumber(holdExpiresOn)) {
      return { status: 'on_hold', requiredRole: tier, holdExpiresOn };
    }
    return {
      status: 'exception',
      requiredRole: tier,
      holdExpired: true,
      holdExpiredOn: holdExpiresOn,
    };
  }

  if (exceptions.length > 0) {
    let role = tier;
    if (open.some((e) => e.severity === 'block')) role = maxRole(role, 'manager');
    if (open.some((e) => e.code === 'BANK_CHANGED')) {
      role = maxRole(role, policy.bankChangeMinRole.value);
    }
    return { status: 'exception', requiredRole: role };
  }

  // Nothing is wrong with this invoice, but a document of the same vendor in the batch failed: it
  // could be the original this one duplicates, or the PO line it consumes. Never ready, never touchless.
  if (inv.awaitingDocument === true) {
    return { status: 'on_hold', requiredRole: tier, awaitingDocument: true };
  }

  if (inv.totalPaise < policy.autoApproveBelowPaise.value) {
    return { status: 'approved', requiredRole: null, actor: 'system:policy' };
  }
  return { status: 'ready', requiredRole: tier };
}

/**
 * Whether an invoice waits for a failed document of its batch (decision 0045). A failed document
 * attributed to a vendor holds that vendor's invoices; one with no identifiable vendor
 * (`vendorGstin: null`) could be what any invoice duplicates, so it holds all of them.
 */
export function awaitsDocument(
  supplierGstin: string | null,
  failed: readonly { vendorGstin: string | null }[],
): boolean {
  return failed.some((f) => f.vendorGstin === null || f.vendorGstin === supplierGstin);
}
