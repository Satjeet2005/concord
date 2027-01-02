import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { setVisitorToken, useStoredBatchId } from '../lib/batch';
import { ApiError } from '../lib/http';
import { useSession } from '../lib/session';
import type { Batch, DecisionBody, InvoiceDetail, InvoiceListItem } from '../lib/types';
import { type Loadable, USE_FIXTURES } from './source';

// The fixture module is only reachable through these branches. In a production build USE_FIXTURES is
// the constant `false`, so the dynamic imports (and the fixture data) are dropped from the bundle.
const loadFixtures = (): Promise<typeof import('./fixtures')> =>
  import.meta.env.DEV
    ? import('./fixtures')
    : Promise.reject(new Error('fixtures are not part of a production build'));

/** The batch to show: a fixed fixture batch in dev, the one Drop stored otherwise. */
export function useCurrentBatchId(): { batchId: string | null; isFixture: boolean } {
  const stored = useStoredBatchId();
  if (USE_FIXTURES) return { batchId: 'bat_fixture', isFixture: true };
  return { batchId: stored, isFixture: false };
}

/**
 * 'foreign': a real batch id is stored but this session holds no token that opens it (a shared link,
 * or a visitor token that expired), so every read would be refused. Screens show the
 * "belongs to another session" page instead of firing requests.
 */
export function useBatchAccess(): 'ok' | 'foreign' {
  const { batchId, isFixture } = useCurrentBatchId();
  const { hasToken } = useSession();
  return !isFixture && batchId !== null && !hasToken ? 'foreign' : 'ok';
}

type FixtureMod = Awaited<ReturnType<typeof loadFixtures>>;

/** Loads the fixture module and re-renders on every change to its store. */
function useFixtureStore(): FixtureMod | null {
  const [mod, setMod] = useState<FixtureMod | null>(null);
  useEffect(() => {
    if (!USE_FIXTURES) return;
    let live = true;
    loadFixtures().then((m) => live && setMod(m));
    return () => {
      live = false;
    };
  }, []);
  useSyncExternalStore(
    (fn) => (mod ? mod.subscribe(fn) : () => {}),
    () => (mod ? mod.getVersion() : -1),
    () => -1,
  );
  return mod;
}

/** What `GET /v1/batches/:id` says about a batch: where it came from and how far REST thinks it is. */
export type BatchMeta = { source: Batch['source']; status: Batch['status'] };

/**
 * `GET /v1/batches/:id` → `{ source, status }`, or null until known. Read once per batch id: `status`
 * is what REST said then, good for "had it started" and not for "is it finished now" (the Agent's
 * synced state and events are live). The fixture batch is a finished sample. A failed read leaves it
 * null: the source label is then simply not shown.
 */
export function useBatchMeta(batchId: string | null): BatchMeta | null {
  const { endpoints } = useSession();
  // The answer is keyed by batch id, so a late or stale answer is never shown for another batch.
  const [got, setGot] = useState<{ id: string; meta: BatchMeta } | null>(null);
  useEffect(() => {
    if (USE_FIXTURES || !batchId) return;
    let live = true;
    endpoints
      .getBatch(batchId)
      .then((b) => live && setGot({ id: batchId, meta: { source: b.source, status: b.status } }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [batchId, endpoints]);
  if (USE_FIXTURES) return { source: 'sample', status: 'done' };
  return got && got.id === batchId ? got.meta : null;
}

/** `source` of `useBatchMeta` ('upload' | 'sample'), or null until known. */
export function useBatchSource(batchId: string | null): 'upload' | 'sample' | null {
  return useBatchMeta(batchId)?.source ?? null;
}

export type InvoiceListResult = Loadable<{
  items: InvoiceListItem[];
  nextCursor: string | null;
}> & { reload: () => void; loadMore: () => void; loadingMore: boolean };

/** `GET /v1/batches/:id/invoices`. isFixture while it reads the dev-split fixtures. */
export function useInvoiceList(batchId: string | null): InvoiceListResult {
  const { endpoints, visitor } = useSession();
  const access = useBatchAccess();
  const fx = useFixtureStore();
  const [state, setState] = useState<
    Loadable<{ items: InvoiceListItem[]; nextCursor: string | null }>
  >({ status: 'loading', data: null, error: null, isFixture: USE_FIXTURES });
  const [loadingMore, setLoadingMore] = useState(false);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` is the reload trigger; fx.getVersion re-runs on fixture writes
  useEffect(() => {
    if (USE_FIXTURES) {
      if (fx)
        setState({
          status: 'ready',
          data: { items: fx.fixtureItems(), nextCursor: null },
          error: null,
          isFixture: true,
        });
      return;
    }
    if (!batchId || access === 'foreign') {
      setState({ status: 'unavailable', data: null, error: null, isFixture: false });
      return;
    }
    let live = true;
    setState({ status: 'loading', data: null, error: null, isFixture: false });
    endpoints
      .listInvoices(batchId, { limit: 100 })
      .then((r) => live && setState({ status: 'ready', data: r, error: null, isFixture: false }))
      .catch((e: Error) => {
        // The visitor token expired (24 h) or the batch was cleaned up: forget it, so the screen
        // explains that the batch belongs to another session instead of showing a broken list.
        if (visitor && e instanceof ApiError && e.status === 401) setVisitorToken(batchId, null);
        if (live) setState({ status: 'error', data: null, error: e, isFixture: false });
      });
    return () => {
      live = false;
    };
  }, [batchId, endpoints, tick, fx, fx?.getVersion(), access, visitor]);

  const loadMore = useCallback(() => {
    if (USE_FIXTURES || !batchId || state.status !== 'ready' || !state.data.nextCursor) return;
    const { items, nextCursor } = state.data;
    setLoadingMore(true);
    endpoints
      .listInvoices(batchId, { limit: 100, cursor: nextCursor })
      .then((r) =>
        setState({
          status: 'ready',
          data: { items: [...items, ...r.items], nextCursor: r.nextCursor },
          error: null,
          isFixture: false,
        }),
      )
      .catch((e: Error) => setState({ status: 'error', data: null, error: e, isFixture: false }))
      .finally(() => setLoadingMore(false));
  }, [batchId, endpoints, state]);

  return useMemo(
    () => ({ ...state, reload, loadMore, loadingMore }) as InvoiceListResult,
    [state, reload, loadMore, loadingMore],
  );
}

/** `POST /v1/invoices/:id/decision`. isFixture while it writes to the in-memory fixture store. */
export function useDecision(): {
  decide: (invoiceId: string, body: DecisionBody) => Promise<{ status: string }>;
  isFixture: boolean;
} {
  const { endpoints, role } = useSession();
  const decide = useCallback(
    async (invoiceId: string, body: DecisionBody) => {
      if (USE_FIXTURES) return (await loadFixtures()).decideFixture(invoiceId, body, role);
      return endpoints.decide(invoiceId, body);
    },
    [endpoints, role],
  );
  return { decide, isFixture: USE_FIXTURES };
}

export type InvoiceDetailResult = Loadable<InvoiceDetail> & {
  /** Fetch again (after a decision or another reviewer's change). */
  reload: () => void;
  /** Use a detail the server just returned (a field fix returns the re-evaluated invoice). */
  replace: (d: InvoiceDetail) => void;
};

/** `GET /v1/invoices/:id`. isFixture while it reads the dev-split fixtures. */
export function useInvoiceDetail(invoiceId: string | null): InvoiceDetailResult {
  const { endpoints } = useSession();
  const fx = useFixtureStore();
  const [live, setLive] = useState<Loadable<InvoiceDetail>>({
    status: 'loading',
    data: null,
    error: null,
    isFixture: false,
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const replace = useCallback(
    (d: InvoiceDetail) => setLive({ status: 'ready', data: d, error: null, isFixture: false }),
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` is the reload trigger
  useEffect(() => {
    if (USE_FIXTURES) return;
    if (!invoiceId) {
      setLive({ status: 'unavailable', data: null, error: null, isFixture: false });
      return;
    }
    let on = true;
    setLive((l) =>
      l.status === 'ready' && l.data.id === invoiceId
        ? l
        : { status: 'loading', data: null, error: null, isFixture: false },
    );
    endpoints
      .getInvoice(invoiceId)
      .then((d) => on && setLive({ status: 'ready', data: d, error: null, isFixture: false }))
      .catch(
        (e: Error) => on && setLive({ status: 'error', data: null, error: e, isFixture: false }),
      );
    return () => {
      on = false;
    };
  }, [endpoints, invoiceId, tick]);

  if (USE_FIXTURES) {
    if (!invoiceId)
      return { status: 'unavailable', data: null, error: null, isFixture: false, reload, replace };
    if (!fx)
      return { status: 'loading', data: null, error: null, isFixture: true, reload, replace };
    const d = fx.fixtureDetail(invoiceId);
    if (!d)
      return {
        status: 'error',
        data: null,
        error: new Error('Invoice not found'),
        isFixture: true,
        reload,
        replace,
      };
    return { status: 'ready', data: d, error: null, isFixture: true, reload, replace };
  }
  // Between a change of id and the effect that starts the fetch, `live` still holds the previous
  // invoice. Never hand that to a screen that is now showing another one.
  if (live.status === 'ready' && live.data.id !== invoiceId)
    return { status: 'loading', data: null, error: null, isFixture: false, reload, replace };
  return { ...live, reload, replace };
}

type ViewerBox = { page: number; x: number; y: number; w: number; h: number };
export type ViewerSource = {
  url: string;
  /** Sent with the PDF request (the API wants the bearer token). */
  headers?: Record<string, string>;
  fields: { key: string; boxes: ViewerBox[] }[];
};

const box = (c: InvoiceDetail['header'][string] | undefined): ViewerBox[] =>
  c?.page && c.bbox
    ? [{ page: c.page, x: c.bbox[0], y: c.bbox[1], w: c.bbox[2], h: c.bbox[3] }]
    : [];

/**
 * The document and the page/box of every cited field. Live: `pdfUrl` plus the `page` and `bbox`
 * (`[x, y, w, h]`, PDF points, top-left origin) on each CitedValue of the invoice detail.
 * isFixture while it reads the generator PDFs and the citations the oracle path produced.
 */
export function useViewerSource(
  invoiceId: string | null,
  detail: InvoiceDetail | null,
): Loadable<ViewerSource> {
  const { endpoints } = useSession();
  const fx = useFixtureStore();
  const live = useMemo<ViewerSource | null>(() => {
    if (USE_FIXTURES || !detail) return null;
    const fields = [
      ...Object.entries(detail.header).map(([k, v]) => ({ key: `header.${k}`, boxes: box(v) })),
      ...detail.lines.flatMap((l) =>
        Object.entries(l.fields).map(([k, v]) => ({ key: `line.${l.lineNo}.${k}`, boxes: box(v) })),
      ),
    ].filter((f) => f.boxes.length > 0);
    return { url: endpoints.pdfUrl(detail.docId), headers: endpoints.authHeaders(), fields };
  }, [detail, endpoints]);

  if (USE_FIXTURES) {
    if (!invoiceId) return { status: 'unavailable', data: null, error: null, isFixture: false };
    if (!fx) return { status: 'loading', data: null, error: null, isFixture: true };
    const v = fx.viewerSource(invoiceId);
    if (!v) return { status: 'unavailable', data: null, error: null, isFixture: true };
    return { status: 'ready', data: v, error: null, isFixture: true };
  }
  if (!live) return { status: 'unavailable', data: null, error: null, isFixture: false };
  return { status: 'ready', data: live, error: null, isFixture: false };
}
