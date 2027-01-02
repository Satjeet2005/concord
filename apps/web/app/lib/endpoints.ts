import {
  type AskBody,
  Batch,
  CreateBatchResponse,
  EvalRun,
  EvalRunsPage,
  InvoiceDetail,
  InvoiceListItem,
  InvoiceStatus,
  MetricsSummary,
  SampleResponse,
  StartResponse,
  UploadResponse,
} from '@concord/contracts';
import { z } from 'zod';
import { ApiError, ok } from './http';
import type { DecisionBody, FieldFixBody } from './types';

const InvoiceList = z.object({
  items: z.array(InvoiceListItem),
  nextCursor: z.string().nullable(),
});
const DecisionResult = z.object({ status: InvoiceStatus });

export type Endpoints = ReturnType<typeof createEndpoints>;

/** What `uploadFile` needs from XMLHttpRequest; tests pass a fake. */
export type XhrLike = Pick<
  XMLHttpRequest,
  | 'open'
  | 'setRequestHeader'
  | 'send'
  | 'abort'
  | 'status'
  | 'responseText'
  | 'statusText'
  | 'upload'
  | 'onload'
  | 'onerror'
  | 'onabort'
>;

/**
 * Calls for the routes the PRD's API table lists, each parsed with the contract's zod schema so a
 * drifting response fails loudly here and not deep in a component. The hono `hc` client in api.ts
 * takes over once the API types every route (T-24).
 */
export function createEndpoints(opts: {
  baseUrl: string;
  getToken: () => string | null;
  /** Extra request headers, e.g. `X-Concord-Role` for a visitor token. */
  getExtraHeaders?: () => Record<string, string>;
  fetch?: typeof fetch;
  xhr?: () => XhrLike;
}) {
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const url = (path: string) => `${opts.baseUrl.replace(/\/$/, '')}${path}`;
  const headers = (extra?: Record<string, string>): Record<string, string> => {
    const t = opts.getToken();
    return {
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
      ...(t ? (opts.getExtraHeaders?.() ?? {}) : {}),
      ...extra,
    };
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
    /**
     * `PUT /v1/batches/:id/files`. XMLHttpRequest, because fetch cannot report upload progress.
     * A 413 or any other problem+json answer becomes an ApiError, as for every other call.
     */
    uploadFile: (
      batchId: string,
      file: File,
      onProgress: (fraction: number) => void,
      signal?: AbortSignal,
    ) =>
      new Promise<z.infer<typeof UploadResponse>>((resolve, reject) => {
        const x = (opts.xhr ?? (() => new XMLHttpRequest()))();
        x.open('PUT', url(`/v1/batches/${encodeURIComponent(batchId)}/files`));
        const h = headers({ 'content-type': 'application/pdf', 'x-filename': file.name });
        for (const [k, v] of Object.entries(h)) x.setRequestHeader(k, v);
        x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
        x.onerror = () => reject(new ApiError(0, 'NETWORK', 'Network error'));
        x.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
        x.onload = () => {
          if (x.status >= 200 && x.status < 300) {
            try {
              resolve(UploadResponse.parse(JSON.parse(x.responseText)));
              return;
            } catch (e) {
              return reject(e);
            }
          }
          let body: { code?: string; detail?: string; title?: string } = {};
          try {
            body = JSON.parse(x.responseText);
          } catch {
            // not problem+json
          }
          reject(
            new ApiError(
              x.status,
              body.code ?? (x.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL'),
              body.detail ?? body.title ?? x.statusText,
            ),
          );
        };
        signal?.addEventListener('abort', () => x.abort());
        x.send(file as unknown as XMLHttpRequestBodyInit);
      }),
    getInvoice: (id: string) =>
      json(f(url(`/v1/invoices/${encodeURIComponent(id)}`), { headers: headers() }), InvoiceDetail),
    /** `PATCH /v1/invoices/:id/fields/:name`: stores a correction and returns the re-evaluated invoice. */
    fixField: (id: string, name: string, body: FieldFixBody) =>
      json(
        f(url(`/v1/invoices/${encodeURIComponent(id)}/fields/${encodeURIComponent(name)}`), {
          method: 'PATCH',
          headers: headers({ 'content-type': 'application/json' }),
          body: JSON.stringify(body),
        }),
        InvoiceDetail,
      ),
    metrics: (q: { batchId?: string; from?: string; to?: string } = {}) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
      return json(
        f(url(`/v1/metrics/summary${p.size ? `?${p}` : ''}`), { headers: headers() }),
        MetricsSummary,
      );
    },
    /** The eval scoreboard is public (decision 0049): no bearer token, so a stale visitor token cannot turn it into a 401. */
    evalRuns: () => json(f(url('/v1/eval-runs')), EvalRunsPage),
    evalRun: (id: string) => json(f(url(`/v1/eval-runs/${encodeURIComponent(id)}`)), EvalRun),
    /** `POST /v1/ask`: the raw streaming response; `readAskStream` parses it. */
    ask: async (body: AskBody, signal?: AbortSignal) =>
      ok(
        await f(url('/v1/ask'), {
          method: 'POST',
          headers: headers({ 'content-type': 'application/json' }),
          body: JSON.stringify(body),
          ...(signal ? { signal } : {}),
        }),
      ),
    /** Auth header for the PDF fetch (the viewer sends it; a plain <img>/<a> could not). */
    authHeaders: () => headers(),
    /** PDFs are fetched by the viewer with the bearer header, so this only builds the URL. */
    pdfUrl: (docId: string) => url(`/v1/documents/${encodeURIComponent(docId)}/pdf`),
  };
}
