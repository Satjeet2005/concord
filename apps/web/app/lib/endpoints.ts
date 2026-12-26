import {
  Batch,
  CreateBatchResponse,
  InvoiceListItem,
  InvoiceStatus,
  SampleResponse,
  StartResponse,
} from '@concord/contracts';
import { z } from 'zod';
import { ok } from './http';
import type { DecisionBody } from './types';

const InvoiceList = z.object({
  items: z.array(InvoiceListItem),
  nextCursor: z.string().nullable(),
});
const DecisionResult = z.object({ status: InvoiceStatus });

export type Endpoints = ReturnType<typeof createEndpoints>;

/**
 * Calls for the routes the PRD's API table lists, each parsed with the contract's zod schema so a
 * drifting response fails loudly here and not deep in a component. The hono `hc` client in api.ts
 * takes over once the API types every route (T-24).
 */
export function createEndpoints(opts: {
  baseUrl: string;
  getToken: () => string | null;
  fetch?: typeof fetch;
}) {
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const url = (path: string) => `${opts.baseUrl.replace(/\/$/, '')}${path}`;
  const headers = (extra?: Record<string, string>): Record<string, string> => {
    const t = opts.getToken();
    return { ...(t ? { Authorization: `Bearer ${t}` } : {}), ...extra };
  };
  const json = async <T>(res: Promise<Response>, schema: z.ZodType<T>): Promise<T> =>
    schema.parse(await (await ok(await res)).json());

  return {
    health: async () =>
      (await ok(await f(url('/v1/health')))).json() as Promise<{ status: string }>,
    createBatch: (name?: string) =>
      json(
        f(url('/v1/batches'), {
          method: 'POST',
          headers: headers({ 'content-type': 'application/json' }),
          body: JSON.stringify(name ? { name } : {}),
        }),
        CreateBatchResponse,
      ),
    startBatch: (id: string) =>
      json(
        f(url(`/v1/batches/${encodeURIComponent(id)}/start`), {
          method: 'POST',
          headers: headers(),
        }),
        StartResponse,
      ),
    sampleBatch: () =>
      json(f(url('/v1/batches/sample'), { method: 'POST', headers: headers() }), SampleResponse),
    getBatch: (id: string) =>
      json(f(url(`/v1/batches/${encodeURIComponent(id)}`), { headers: headers() }), Batch),
    listInvoices: (
      batchId: string,
      q: { status?: string; sort?: string; cursor?: string; limit?: number } = {},
    ) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v));
      const qs = p.size ? `?${p}` : '';
      return json(
        f(url(`/v1/batches/${encodeURIComponent(batchId)}/invoices${qs}`), { headers: headers() }),
        InvoiceList,
      );
    },
    decide: (invoiceId: string, body: DecisionBody) =>
      json(
        f(url(`/v1/invoices/${encodeURIComponent(invoiceId)}/decision`), {
          method: 'POST',
          headers: headers({ 'content-type': 'application/json' }),
          body: JSON.stringify(body),
        }),
        DecisionResult,
      ),
    /** PDFs are fetched by the viewer with the bearer header, so this only builds the URL. */
    pdfUrl: (docId: string) => url(`/v1/documents/${encodeURIComponent(docId)}/pdf`),
  };
}
