import {
  AskBody,
  Batch,
  CreateBatchBody,
  CreateBatchResponse,
  CreateGrnBody,
  CreateGrnResponse,
  DecisionBody,
  DecisionResponse,
  EvalRun,
  EvalRunCreated,
  EvalRunInput,
  EvalRunsPage,
  FieldFixBody,
  HealthResponse,
  InvoiceDetail,
  InvoiceListPage,
  InvoiceListQuery,
  MastersCounts,
  MastersImport,
  MetricsQuery,
  MetricsSummary,
  Problem,
  ReindexBody,
  ReindexResponse,
  ReprocessBody,
  ReprocessResponse,
  SampleCapProblem,
  SampleResponse,
  ShowcaseInfo,
  StartResponse,
  UploadResponse,
} from '@concord/contracts';
import { OpenAPIHono, type RouteConfig, z } from '@hono/zod-openapi';

/**
 * The OpenAPI 3.1 document of the v1 API, built from the zod schemas in `packages/contracts` (the
 * same ones the routes parse with). Routes stay plain Hono so the chained `AppType` keeps feeding
 * the typed `hc` client; `test/openapi.test.ts` fails when a route and this document disagree
 * (decision 0039). `apps/api/openapi.json` is generated from this file by `pnpm openapi`.
 */
const user = [{ userToken: [] }];
const ci = [{ ciToken: [] }];
const id = (what: string) => z.object({ id: z.string().describe(`${what} id`) });

const json = <T extends z.ZodType>(schema: T) => ({ 'application/json': { schema } });
const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: json(schema),
});
const err = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const capErr = {
  description:
    'The day\u2019s sample cap is used up. `resetsAt` is the next 00:00 UTC, `Retry-After` the seconds until then, `showcaseBatchId` the batch to show instead (once the showcase exists)',
  content: { 'application/problem+json': { schema: SampleCapProblem } },
};
const body = <T extends z.ZodType>(schema: T) => ({
  required: true as const,
  content: json(schema),
});

const common = { 401: err('Missing or unknown bearer token') };

const routes: RouteConfig[] = [
  {
    method: 'get',
    path: '/v1/health',
    tags: ['System'],
    summary: 'Liveness',
    responses: { 200: ok('Alive', HealthResponse) },
  },
  {
    method: 'get',
    path: '/v1/openapi.json',
    tags: ['System'],
    summary: 'This document',
    responses: {
      200: {
        description: 'OpenAPI 3.1',
        content: { 'application/json': { schema: z.object({}).loose() } },
      },
    },
  },

  // Batches
  {
    method: 'post',
    path: '/v1/batches',
    tags: ['Batches'],
    summary: 'Create a batch',
    security: user,
    request: { body: body(CreateBatchBody) },
    responses: { 201: ok('Created', CreateBatchResponse), 400: err('Invalid body'), ...common },
  },
  {
    method: 'put',
    path: '/v1/batches/{id}/files',
    tags: ['Batches'],
    summary: 'Upload one PDF (raw body, at most 1,900,000 bytes)',
    security: user,
    request: {
      params: id('Batch'),
      headers: z.object({ 'x-filename': z.string().optional() }),
      body: {
        required: true,
        content: { 'application/pdf': { schema: z.string().meta({ format: 'binary' }) } },
      },
    },
    responses: {
      201: ok('Stored', UploadResponse),
      400: err('Not a PDF, or the batch is full'),
      404: err('No such batch'),
      413: err('File too large'),
      ...common,
    },
  },
  {
    method: 'post',
    path: '/v1/batches/{id}/start',
    tags: ['Batches'],
    summary: 'Start processing',
    security: user,
    request: { params: id('Batch') },
    responses: {
      202: ok('Started (idempotent)', StartResponse),
      404: err('No such batch'),
      ...common,
    },
  },
  {
    method: 'post',
    path: '/v1/batches/sample',
    tags: ['Batches'],
    summary:
      'Create and start the sample batch (public, rate limited; the CI token draws on its own daily budget)',
    responses: { 202: ok('Started', SampleResponse), 429: capErr },
  },
  {
    method: 'get',
    path: '/v1/batches/{id}',
    tags: ['Batches'],
    summary: 'A batch with counts',
    security: user,
    request: { params: id('Batch') },
    responses: { 200: ok('The batch', Batch), 404: err('No such batch'), ...common },
  },
  {
    method: 'get',
    path: '/v1/batches/{id}/invoices',
    tags: ['Invoices'],
    summary: 'List a batch\u2019s invoices (keyset pagination)',
    security: user,
    request: { params: id('Batch'), query: InvoiceListQuery },
    responses: {
      200: ok('A page', InvoiceListPage),
      400: err('Bad query'),
      404: err('No such batch'),
      ...common,
    },
  },

  // Showcase (decision 0054): one permanent, pre-reconciled batch, read with no token (per-IP limit)
  {
    method: 'get',
    path: '/v1/showcase',
    tags: ['Showcase'],
    summary: 'The showcase batch: its id and whether it has finished',
    responses: { 200: ok('The showcase', ShowcaseInfo), 404: err('No showcase batch yet') },
  },
  {
    method: 'post',
    path: '/v1/showcase',
    tags: ['Operations'],
    summary:
      'Create the showcase batch once, from the internal daily sample budget (CI token); 409 when it exists',
    security: ci,
    responses: {
      202: ok('Started', CreateBatchResponse),
      409: err('It exists already, or the sample files are not loaded'),
      429: err('The internal budget is used up today'),
      401: err('Missing or wrong CI token'),
    },
  },
  {
    method: 'get',
    path: '/v1/showcase/batches/{id}',
    tags: ['Showcase'],
    summary: 'The showcase batch with counts (any other id is 404)',
    request: { params: id('Batch') },
    responses: { 200: ok('The batch', Batch), 404: err('Not the showcase batch') },
  },
  {
    method: 'get',
    path: '/v1/showcase/batches/{id}/invoices',
    tags: ['Showcase'],
    summary: 'The showcase invoices (keyset pagination)',
    request: { params: id('Batch'), query: InvoiceListQuery },
    responses: {
      200: ok('A page', InvoiceListPage),
      400: err('Bad query'),
      404: err('Not the showcase batch'),
    },
  },
  {
    method: 'get',
    path: '/v1/showcase/invoices/{id}',
    tags: ['Showcase'],
    summary: 'One showcase invoice with its fields, lines, exceptions and evidence',
    request: { params: id('Invoice') },
    responses: { 200: ok('The invoice', InvoiceDetail), 404: err('Not a showcase invoice') },
  },
  {
    method: 'get',
    path: '/v1/showcase/documents/{id}/pdf',
    tags: ['Showcase'],
    summary: 'The PDF of a showcase document',
    request: { params: id('Document') },
    responses: {
      200: {
        description: 'The PDF',
        content: { 'application/pdf': { schema: z.string().meta({ format: 'binary' }) } },
      },
      404: err('Not a showcase document'),
    },
  },
  {
    method: 'get',
    path: '/v1/showcase/metrics/summary',
    tags: ['Showcase'],
    summary: 'Impact figures of the showcase batch (always that batch, whatever batchId is sent)',
    request: { query: MetricsQuery },
    responses: { 200: ok('Metrics', MetricsSummary), 400: err('Bad window') },
  },

  // Review
  {
    method: 'get',
    path: '/v1/invoices/{id}',
    tags: ['Invoices'],
    summary: 'Everything needed to review one invoice',
    security: user,
    request: { params: id('Invoice') },
    responses: { 200: ok('The invoice', InvoiceDetail), 404: err('No such invoice'), ...common },
  },
  {
    method: 'patch',
    path: '/v1/invoices/{id}/fields/{name}',
    tags: ['Invoices'],
    summary: 'Correct an extracted field; re-runs validate, match and route',
    security: user,
    request: { params: z.object({ id: z.string(), name: z.string() }), body: body(FieldFixBody) },
    responses: {
      200: ok('The invoice after the fix', InvoiceDetail),
      400: err('Invalid value or field'),
      404: err('No such invoice or line'),
      409: err('The invoice is decided'),
      ...common,
    },
  },
  {
    method: 'post',
    path: '/v1/invoices/{id}/decision',
    tags: ['Invoices'],
    summary: 'Approve, hold, reject or request a credit note',
    security: user,
    request: { params: id('Invoice'), body: body(DecisionBody) },
    responses: {
      200: ok('Decided', DecisionResponse),
      400: err('Reason missing'),
      403: err('Role or approval limit too low'),
      404: err('No such invoice'),
      409: err('Stale expectedStatus or impossible transition'),
      ...common,
    },
  },
  {
    method: 'post',
    path: '/v1/invoices/{id}/reprocess',
    tags: ['Invoices'],
    summary: 'Extract again with another prompt version',
    security: user,
    request: { params: id('Invoice'), body: { required: false, content: json(ReprocessBody) } },
    responses: {
      202: ok('Started (idempotent per document and version)', ReprocessResponse),
      400: err('Unknown prompt version'),
      404: err('No such invoice'),
      409: err('Already extracted with that version, or decided'),
      ...common,
    },
  },
  {
    method: 'get',
    path: '/v1/documents/{id}/pdf',
    tags: ['Invoices'],
    summary: 'The stored PDF',
    security: user,
    request: { params: id('Document') },
    responses: {
      200: {
        description: 'The PDF',
        content: { 'application/pdf': { schema: z.string().meta({ format: 'binary' }) } },
      },
      404: err('No such document'),
      ...common,
    },
  },
  {
    method: 'post',
    path: '/v1/grns',
    tags: ['Masters'],
    summary: 'Add a goods receipt; re-evaluates the PO\u2019s invoices',
    security: user,
    request: { body: body(CreateGrnBody) },
    responses: {
      201: ok('Added', CreateGrnResponse),
      400: err('Invalid lines'),
      404: err('No such PO'),
      409: err('GRN number exists'),
      ...common,
    },
  },

  // Insight
  {
    method: 'get',
    path: '/v1/metrics/summary',
    tags: ['Insight'],
    summary:
      'Impact metrics for a batch or date range; a visitor token always gets its own batch, whatever batchId it sends',
    security: user,
    request: { query: MetricsQuery },
    responses: { 200: ok('Metrics', MetricsSummary), 400: err('Bad window'), ...common },
  },
  {
    method: 'post',
    path: '/v1/ask',
    tags: ['Insight'],
    summary:
      'Ask about the ledger; the answer is verified, then streamed (AI SDK UI message stream)',
    security: user,
    request: { body: body(AskBody) },
    responses: {
      200: {
        description:
          'text/event-stream of text-start, text-delta, text-end and a data-citations part',
        content: { 'text/event-stream': { schema: z.string() } },
      },
      400: err('Bad question'),
      429: err('Rate limited, or the model quota is used up'),
      ...common,
    },
  },

  // Evals
  {
    method: 'post',
    path: '/v1/eval-runs',
    tags: ['Evals'],
    summary: 'CI posts an eval report',
    security: ci,
    request: { body: body(EvalRunInput) },
    responses: {
      201: ok('Stored', EvalRunCreated),
      400: err('Malformed report'),
      401: err('Not the CI token'),
    },
  },
  {
    method: 'get',
    path: '/v1/eval-runs',
    tags: ['Evals'],
    summary:
      'The headline eval runs (held-out first); public, no token, per-IP limit. CI pull-request runs are left out',
    request: { query: z.object({ split: z.enum(['dev', 'test']).optional() }) },
    responses: {
      200: ok('Runs', EvalRunsPage),
      400: err('Bad split'),
      429: err('Rate limited'),
    },
  },
  {
    method: 'get',
    path: '/v1/eval-runs/{id}',
    tags: ['Evals'],
    summary: 'One eval run with metrics and case results; public, no token, per-IP limit',
    request: { params: id('Eval run') },
    responses: {
      200: ok('The run', EvalRun),
      404: err('No such run'),
      429: err('Rate limited'),
    },
  },

  // Operations (CI token)
  {
    method: 'post',
    path: '/v1/masters/import',
    tags: ['Operations'],
    summary: 'Load vendors, POs and GRNs (the ERP seed)',
    security: ci,
    request: { body: body(MastersImport) },
    responses: {
      200: ok('Rows written', MastersCounts),
      400: err('Invalid'),
      413: err('Too many statements'),
      401: err('Not the CI token'),
    },
  },
  {
    method: 'get',
    path: '/v1/masters/counts',
    tags: ['Operations'],
    summary: 'Rows now in the master tables',
    security: ci,
    responses: { 200: ok('Counts', MastersCounts), 401: err('Not the CI token') },
  },
  {
    method: 'put',
    path: '/v1/samples',
    tags: ['Operations'],
    summary: 'Load one sample PDF (header X-Sample-Key)',
    security: ci,
    request: {
      headers: z.object({ 'x-sample-key': z.string() }),
      body: {
        required: true,
        content: { 'application/pdf': { schema: z.string().meta({ format: 'binary' }) } },
      },
    },
    responses: {
      200: { description: 'Stored' },
      400: err('Bad key or not a PDF'),
      413: err('File too large'),
      401: err('Not the CI token'),
    },
  },
  {
    method: 'post',
    path: '/v1/policy/reindex',
    tags: ['Operations'],
    summary: 'Re-embed policy and contract documents',
    security: ci,
    request: { body: body(ReindexBody) },
    responses: {
      202: ok('Indexed', ReindexResponse),
      400: err('Invalid'),
      413: err('More than 5 documents'),
      401: err('Not the CI token'),
    },
  },
];

/** The paths and methods the document describes, as `METHOD /path/{param}` strings. */
export const documentedRoutes = (): string[] =>
  routes.map((r) => `${r.method.toUpperCase()} ${r.path}`).sort();

export function buildOpenApi(): object {
  const doc = new OpenAPIHono();
  doc.openAPIRegistry.registerComponent('securitySchemes', 'userToken', {
    type: 'http',
    scheme: 'bearer',
    description: 'A demo user token (clerk, manager or CFO).',
  });
  doc.openAPIRegistry.registerComponent('securitySchemes', 'ciToken', {
    type: 'http',
    scheme: 'bearer',
    description: 'The CI_TOKEN secret, for machine routes.',
  });
  for (const r of routes) doc.openAPIRegistry.registerPath(r);
  return doc.getOpenAPI31Document({
    openapi: '3.1.0',
    info: {
      title: 'Concord API',
      version: '1.0.0',
      description:
        "Three-way match for Indian accounts payable. Money is integer paise, quantities integer milli-units, rates basis points. Errors are application/problem+json with a stable code. WebSocket: /agents/batch-agent/{batchId} (subprotocols concord.v1 and bearer.<token>); its frames are ConcordEvent v1 JSON. POST /v1/batches/sample also returns a visitorToken: a bearer token bound to that sample batch for 24 h. It reads the batch and its invoices, opens that batch's WebSocket, decides on its invoices and asks (under a small daily cap); the X-Concord-Role header (clerk, manager, cfo) picks the role it acts as, and only visitor tokens may send it. GET /v1/metrics/summary also accepts it and always answers for that batch. POST /v1/batches/sample with the CI token as bearer counts against a separate internal daily budget and never takes a public slot. GET /v1/eval-runs and /v1/eval-runs/{id} need no token. Every other route answers 403 and any other batch 404. GET /v1/showcase and the GET routes under /v1/showcase (batch, invoices, invoice with its exceptions, PDF, Impact) need no token and are limited per IP; the showcase is read-only, so every write and Ask on it is refused with 403. The 429 of POST /v1/batches/sample carries resetsAt, showcaseBatchId and a real Retry-After.",
    },
    servers: [
      { url: 'https://concord-api-staging.satjeet2005.workers.dev', description: 'Staging' },
    ],
  });
}
