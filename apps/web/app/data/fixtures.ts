/**
 * Fixture store behind the isFixture hooks. Imported only from `if (USE_FIXTURES)` branches, so it
 * never reaches a production bundle. The marker string below is what the production-build test
 * searches for.
 */
import { decide, releasedStatus } from '@concord/core';
import policy from '../../../api/config/policy/ap_policy.json';
import raw from '../../test/fixtures/dev.json';
import viewer from '../../test/fixtures/viewer.json';
import { ApiError } from '../lib/http';
import type {
  DecisionBody,
  InvoiceDetail,
  InvoiceListItem,
  InvoiceStatus,
  Role,
} from '../lib/types';

export const FIXTURE_MARKER = 'CONCORD_FIXTURE_DATA';
export const FIXTURE_BATCH_ID = 'bat_fixture';

export type FixtureDetail = InvoiceDetail;
type Row = { item: InvoiceListItem; detail: FixtureDetail };

let rows: Row[] = structuredClone((raw as unknown as { invoices: Row[] }).invoices);
const listeners = new Set<() => void>();
let version = 0;

export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const getVersion = () => version;
const emit = () => {
  version++;
  for (const l of listeners) l();
};

export const fixtureItems = (): InvoiceListItem[] => rows.map((r) => r.item);
export const fixtureDetail = (id: string): FixtureDetail | null =>
  rows.find((r) => r.item.id === id)?.detail ?? null;
export const fixtureItem = (id: string): InvoiceListItem | null =>
  rows.find((r) => r.item.id === id)?.item ?? null;
export function resetFixtures() {
  rows = structuredClone((raw as unknown as { invoices: Row[] }).invoices);
  emit();
}

const TIERS = (policy as { approvalMatrix: { tiers: { role: Role; maxPaise: number | null }[] } })
  .approvalMatrix.tiers;

/**
 * `POST /v1/invoices/:id/decision` against the store. The rules are the API's own: this calls
 * `decide()` from @concord/core with the real approval tiers, so the 400, 403 and 409 paths here are
 * the ones the server takes. A waived block exception is marked `waived`, as the route does.
 */
export function decideFixture(
  id: string,
  body: DecisionBody,
  actor: Role,
): { status: InvoiceStatus } {
  const row = rows.find((r) => r.item.id === id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'No such invoice.');
  const it = row.item;
  const r = decide({
    action: body.action,
    reason: body.reason ?? null,
    expectedStatus: body.expectedStatus,
    invoice: {
      status: it.status,
      requiredRole: it.requiredRole,
      totalPaise: it.totalPaise ?? 0,
      holdReason: row.detail.holdReason,
    },
    exceptions: row.detail.exceptions.map((e) => ({
      id: e.id,
      code: e.code,
      severity: e.severity,
      status: e.status,
    })),
    actor: {
      role: actor,
      approvalLimitPaise: TIERS.find((t) => t.role === actor)?.maxPaise ?? null,
    },
  });
  if (!r.ok) {
    const status = { INVALID_STATE: 409, FORBIDDEN_ROLE: 403, VALIDATION_FAILED: 400 }[r.code];
    throw new ApiError(status, r.code, r.message);
  }
  // A release routes the invoice again; the fixture has no router, so it goes where open exceptions say.
  const next: InvoiceStatus =
    r.nextStatus === 'reroute'
      ? releasedStatus(
          {
            status: row.detail.exceptions.some((e) => e.status === 'open') ? 'exception' : 'ready',
            requiredRole: it.requiredRole,
          },
          it.requiredRole ?? 'clerk',
        ).status
      : r.nextStatus;
  rows = rows.map((x) =>
    x.item.id === id
      ? {
          item: { ...x.item, status: next, updatedAt: x.item.updatedAt + 1 },
          detail: {
            ...x.detail,
            status: next,
            holdReason: next === 'on_hold' ? (r.holdReason ?? null) : null,
            exceptions: x.detail.exceptions.map((e) =>
              r.waive.includes(e.id) ? { ...e, status: 'waived' as const } : e,
            ),
            decisions: [
              ...x.detail.decisions,
              {
                actorName: `Demo ${actor}`,
                action: body.action,
                reason: body.reason?.trim() || null,
                createdAt: Date.now(),
              },
            ],
          },
        }
      : x,
  );
  emit();
  return { status: next };
}

type ViewerRow = {
  pdf: string;
  layout: string;
  fields: { key: string; boxes: { page: number; x: number; y: number; w: number; h: number }[] }[];
};
/** The generator PDF (served by the dev-only Vite plugin) and its real citations, if this invoice has them. */
export const viewerSource = (id: string) => {
  const v = (viewer as unknown as Record<string, ViewerRow>)[id];
  return v ? { url: `/__dev/pdf/${v.pdf}`, layout: v.layout, fields: v.fields } : null;
};
