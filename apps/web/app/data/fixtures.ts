/**
 * Fixture store behind the isFixture hooks. Imported only from `if (USE_FIXTURES)` branches, so it
 * never reaches a production bundle. The marker string below is what the production-build test
 * searches for.
 */
import { ROLE_ORDER } from '@concord/contracts';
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

const rank = (r: Role) => ROLE_ORDER.indexOf(r);

/** Mirrors the PRD's decision rules so the UI's 403 and 409 paths are exercised in dev. */
export function decideFixture(
  id: string,
  body: DecisionBody,
  actor: Role,
): { status: InvoiceStatus } {
  const row = rows.find((r) => r.item.id === id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'No such invoice.');
  const it = row.item;
  if (it.status !== body.expectedStatus)
    throw new ApiError(409, 'INVALID_STATE', `Invoice is ${it.status}.`);
  if (it.requiredRole && rank(actor) < rank(it.requiredRole))
    throw new ApiError(403, 'FORBIDDEN_ROLE', `Needs ${it.requiredRole}.`);
  const openBlock = row.detail.exceptions.some(
    (e) => e.status === 'open' && e.severity === 'block',
  );
  const from = it.status;
  let next: InvoiceStatus;
  switch (body.action) {
    case 'approve':
      if (
        !(
          from === 'ready' ||
          (from === 'exception' && (!openBlock || rank(actor) >= rank('manager')))
        )
      )
        throw new ApiError(409, 'INVALID_STATE', 'Cannot approve from here.');
      next = 'approved';
      break;
    case 'reject':
      if (!['ready', 'exception', 'on_hold'].includes(from))
        throw new ApiError(409, 'INVALID_STATE', 'Cannot reject from here.');
      next = 'rejected';
      break;
    case 'hold':
      if (!['ready', 'exception'].includes(from))
        throw new ApiError(409, 'INVALID_STATE', 'Cannot hold from here.');
      next = 'on_hold';
      break;
    default:
      if (!['ready', 'exception'].includes(from))
        throw new ApiError(409, 'INVALID_STATE', 'Cannot request a credit note from here.');
      next = 'on_hold';
  }
  rows = rows.map((r) =>
    r.item.id === id
      ? {
          item: { ...r.item, status: next, updatedAt: r.item.updatedAt + 1 },
          detail: {
            ...r.detail,
            status: next,
            decisions: [
              ...r.detail.decisions,
              {
                actorName: `Demo ${actor}`,
                action: body.action,
                reason: body.reason ?? null,
                createdAt: Date.now(),
              },
            ],
          },
        }
      : r,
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
