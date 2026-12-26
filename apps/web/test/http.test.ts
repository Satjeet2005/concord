// @vitest-environment node
import { InvoiceStatus } from '@concord/contracts';
import { describe, expect, it } from 'vitest';
import { createEndpoints } from '../app/lib/endpoints';
import { ApiError, describeApiError, toApiError } from '../app/lib/http';
import { stageOf } from '../app/lib/steps';
import fixtures from './fixtures/dev.json';

const problem = (status: number, code: string, detail = 'x') =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'T', status, code, detail }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

describe('errors', () => {
  it('reads problem+json into an ApiError with the stable code', async () => {
    const e = await toApiError(problem(409, 'INVALID_STATE', 'taken'));
    expect(e).toBeInstanceOf(ApiError);
    expect([e.status, e.code, e.message]).toEqual([409, 'INVALID_STATE', 'taken']);
  });
  it('falls back to PAYLOAD_TOO_LARGE for a bare 413', async () => {
    expect((await toApiError(new Response('nope', { status: 413 }))).code).toBe(
      'PAYLOAD_TOO_LARGE',
    );
  });
  it('gives 403, 409 and 413 plain messages', () => {
    expect(describeApiError(new ApiError(403, 'FORBIDDEN_ROLE', ''), 'clerk')).toMatch(
      /clerk can't do this/,
    );
    expect(describeApiError(new ApiError(409, 'INVALID_STATE', ''))).toMatch(
      /Another reviewer already acted/,
    );
    expect(describeApiError(new ApiError(413, 'PAYLOAD_TOO_LARGE', ''))).toMatch(/1\.9 MB/);
    expect(describeApiError(new TypeError('Failed to fetch'))).toMatch(
      /Could not reach the server/,
    );
  });
});

describe('G14 stages', () => {
  it('folds classify into parse and route into match, hides finalize', () => {
    expect(stageOf('classify')).toBe('parse');
    expect(stageOf('route')).toBe('match');
    expect(stageOf('explain')).toBe('explain');
    expect(stageOf('finalize')).toBeNull();
  });
});

describe('endpoints', () => {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const make = (respond: () => Response, token: string | null = 'tok') =>
    createEndpoints({
      baseUrl: 'http://api.test/',
      getToken: () => token,
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return respond();
      }) as typeof fetch,
    });

  it('sends the bearer token and parses a batch with the contract schema', async () => {
    const ep = make(() =>
      Response.json({
        id: 'b1',
        name: null,
        source: 'sample',
        status: 'done',
        workflowId: null,
        createdAt: 1,
        completedAt: 2,
        counts: {
          documents: 3,
          invoices: Object.fromEntries(
            InvoiceStatus.options.map((st) => [st, st === 'ready' ? 2 : 0]),
          ),
        },
      }),
    );
    const b = await ep.getBatch('b1');
    expect(b.counts.documents).toBe(3);
    const last = calls[calls.length - 1];
    expect(last?.url).toBe('http://api.test/v1/batches/b1');
    expect(new Headers(last?.init?.headers).get('authorization')).toBe('Bearer tok');
  });

  it('parses a list built from dev-split fixtures and passes query parameters', async () => {
    const items = fixtures.invoices.slice(0, 3).map((i) => ({
      id: i.id,
      docId: i.docId,
      filename: i.filename,
      invoiceNumber: i.invoiceNumber,
      vendorName: i.vendorName,
      invoiceDate: i.invoiceDate,
      totalPaise: i.totalPaise,
      status: i.status,
      amountAtRiskPaise: i.amountAtRiskPaise,
      exceptionCodes: i.exceptionCodes,
      requiredRole: i.requiredRole,
      updatedAt: i.updatedAt,
    }));
    const ep = make(() => Response.json({ items, nextCursor: null }));
    const r = await ep.listInvoices('b1', { status: 'exception', limit: 25 });
    expect(r.items).toHaveLength(3);
    expect(calls.at(-1)?.url).toBe(
      'http://api.test/v1/batches/b1/invoices?status=exception&limit=25',
    );
  });

  it('fails loudly when the response drifts from the contract', async () => {
    const ep = make(() => Response.json({ items: [{ id: 1 }], nextCursor: null }));
    await expect(ep.listInvoices('b1')).rejects.toThrow();
  });

  it('turns a 403 into FORBIDDEN_ROLE and a 409 into INVALID_STATE', async () => {
    await expect(
      make(() => problem(403, 'FORBIDDEN_ROLE')).decide('i1', {
        action: 'approve',
        reviewMs: 5,
        expectedStatus: 'ready',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_ROLE' });
    await expect(
      make(() => problem(409, 'INVALID_STATE')).decide('i1', {
        action: 'approve',
        reviewMs: 5,
        expectedStatus: 'ready',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });
  });

  it('posts the decision body the PRD defines', async () => {
    const ep = make(() => Response.json({ status: 'approved' }));
    await ep.decide('i 1', { action: 'approve', reviewMs: 1200, expectedStatus: 'ready' });
    const c = calls.at(-1);
    if (!c) throw new Error('no call');
    expect(c.url).toBe('http://api.test/v1/invoices/i%201/decision');
    expect(JSON.parse(c.init?.body as string)).toEqual({
      action: 'approve',
      reviewMs: 1200,
      expectedStatus: 'ready',
    });
  });
});
