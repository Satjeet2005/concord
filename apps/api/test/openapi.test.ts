import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { buildOpenApi, documentedRoutes } from '../src/openapi';

const toOpenApiPath = (p: string) => p.replace(/:([A-Za-z]+)/g, '{$1}');

describe('OpenAPI document', () => {
  it('describes every route the app registers, and nothing else', () => {
    const registered = app.routes
      .filter((r) => r.method !== 'ALL' && r.path.startsWith('/v1/'))
      .map((r) => `${r.method} ${toOpenApiPath(r.path)}`);
    const unique = [...new Set(registered)].sort();
    expect(documentedRoutes()).toEqual(unique);
  });

  it('matches the committed apps/api/openapi.json (run `pnpm openapi`)', () => {
    const file = join(import.meta.dirname, '../openapi.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(
      JSON.parse(JSON.stringify(buildOpenApi())),
    );
  });

  it('is served, unauthenticated, at /v1/openapi.json', async () => {
    const res = await app.request('/v1/openapi.json');
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { openapi: string; paths: object };
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths).length).toBeGreaterThan(15);
  });
});
