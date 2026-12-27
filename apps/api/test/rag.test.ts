import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeDb } from '../src/db/client';
import type { ChunkMeta } from '../src/rag/chunk';
import { indexDocs, searchPolicy } from '../src/rag/search';
import type { Embedder, VectorFilter, VectorHit, VectorItem, VectorStore } from '../src/rag/types';
import { WorkersAiEmbedder } from '../src/rag/workers-ai';
import { openDb } from './helpers/d1';

type TestDb = Awaited<ReturnType<typeof openDb>>;

/** Bag-of-words embedder over a fixed vocabulary: cosine is word overlap. */
const VOCAB = [
  'price',
  'tolerance',
  'quantity',
  'received',
  'bank',
  'approval',
  'matrix',
  'duplicate',
];
const fake: Embedder = {
  model: 'fake',
  embed: async (texts) =>
    texts.map((t) => Float32Array.from(VOCAB.map((w) => (t.toLowerCase().includes(w) ? 1 : 0)))),
};
const cos = (a: Float32Array, b: Float32Array) => {
  let d = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    d += (a[i] ?? 0) * (b[i] ?? 0);
    x += (a[i] ?? 0) ** 2;
    y += (b[i] ?? 0) ** 2;
  }
  return x === 0 || y === 0 ? 0 : d / Math.sqrt(x * y);
};
class MemStore implements VectorStore {
  items = new Map<string, VectorItem>();
  async upsert(items: VectorItem[]) {
    for (const i of items) this.items.set(i.id, i);
  }
  async getByIds(ids: string[]) {
    return ids.flatMap((id) => {
      const i = this.items.get(id);
      return i ? [{ id, meta: i.meta as ChunkMeta }] : [];
    });
  }
  async query(v: Float32Array, o: { topK: number; filter?: VectorFilter }): Promise<VectorHit[]> {
    return [...this.items.values()]
      .filter((i) => !o.filter?.docType || i.meta.docType === o.filter.docType)
      .filter((i) => !o.filter?.vendorId || i.meta.vendorId === o.filter.vendorId)
      .map((i) => ({ id: i.id, score: cos(v, i.vector), meta: i.meta as ChunkMeta }))
      .sort((a, b) => b.score - a.score)
      .slice(0, o.topK);
  }
}

const POLICY = `### AP-4.2 Price tolerance\n\nPrice tolerance is 2%.\n\n### AP-4.3 Quantity received\n\nQuantity received limits billing.\n\n### AP-8.2 Bank changes\n\nBank change needs approval.\n`;
const CONTRACT = `### CT-2.1 Pricing basis\n\nPrice tolerance for this vendor.\n`;

describe('indexDocs and searchPolicy', () => {
  it('returns the clause that matches, with its id, and drops weak hits', async () => {
    const store = new MemStore();
    await indexDocs({ embedder: fake, store }, [{ docType: 'policy', markdown: POLICY }]);
    const hits = await searchPolicy({ embedder: fake, store }, 'what is the price tolerance');
    expect(hits[0]?.clauseId).toBe('AP-4.2');
    expect(hits.every((h) => h.score >= 0.6)).toBe(true);
    expect(await searchPolicy({ embedder: fake, store }, 'unrelated words only')).toEqual([]);
  });

  it('filters by docType and vendor, and re-indexing does not duplicate', async () => {
    const store = new MemStore();
    const docs = [
      { docType: 'policy' as const, markdown: POLICY },
      { docType: 'contract' as const, vendorId: 'v1', markdown: CONTRACT },
      { docType: 'contract' as const, vendorId: 'v2', markdown: CONTRACT },
    ];
    await indexDocs({ embedder: fake, store }, docs);
    await indexDocs({ embedder: fake, store }, docs);
    expect(store.items.size).toBe(5);
    const c = await searchPolicy({ embedder: fake, store }, 'price tolerance', {
      docType: 'contract',
      vendorId: 'v1',
    });
    expect(c.map((h) => h.vendorId)).toEqual(['v1']);
    expect(c[0]?.clauseId).toBe('CT-2.1');
  });

  it('returns at most 3 results', async () => {
    const store = new MemStore();
    const md = ['a', 'b', 'c', 'd', 'e']
      .map((x, i) => `### AP-1.${i + 1} T${x}\n\nprice tolerance quantity received\n`)
      .join('\n');
    await indexDocs({ embedder: fake, store }, [{ docType: 'policy', markdown: md }]);
    expect(
      (await searchPolicy({ embedder: fake, store }, 'price tolerance quantity received')).length,
    ).toBe(3);
  });
});

describe('WorkersAiEmbedder cache', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await openDb();
  });
  afterAll(async () => {
    await t.dispose();
  });

  it('embeds each distinct text once, ever', async () => {
    let calls = 0;
    let texts = 0;
    const ai = {
      run: async (_m: string, i: { text: string[] }) => {
        calls++;
        texts += i.text.length;
        return { data: i.text.map((s) => [s.length, 1, 0]) };
      },
    } as unknown as Ai;
    const e = new WorkersAiEmbedder(ai, makeDb(t.d1));
    const a = await e.embed(['one', 'two', 'one']);
    expect(a).toHaveLength(3);
    expect(texts).toBe(2);
    const b = await e.embed(['two', 'three']);
    expect(texts).toBe(3);
    expect(b[0]?.[0]).toBe(3);
    expect(calls).toBe(2);
    await e.embed(['one', 'two', 'three']);
    expect(calls).toBe(2);
  });
});

describe('labelled policy questions', () => {
  it('are 30, each pointing at a clause that exists in the corpus', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const qs = JSON.parse(
      readFileSync(join(__dirname, 'fixtures/policy-questions.json'), 'utf8'),
    ) as Array<{ id: string; clauseId: string; docType: string }>;
    expect(qs).toHaveLength(30);
    const { chunkMarkdown } = await import('../src/rag/chunk');
    const policyIds = new Set(
      chunkMarkdown(readFileSync(join(__dirname, '../config/policy/ap_policy.md'), 'utf8'), {
        docType: 'policy',
      }).map((c) => c.meta.clauseId),
    );
    for (const q of qs.filter((x) => x.docType === 'policy'))
      expect(policyIds.has(q.clauseId)).toBe(true);
    expect(
      qs.filter((x) => x.docType === 'contract').every((x) => x.clauseId.startsWith('CT-')),
    ).toBe(true);
  });
});

describe('POST /v1/policy/reindex', () => {
  it('needs the CI token, validates, and indexes through the bindings', async () => {
    const { app } = await import('../src/app');
    const t2 = await openDb();
    try {
      const upserts: unknown[][] = [];
      const env = {
        DB: t2.d1,
        CI_TOKEN: 'ci',
        AI: {
          run: async (_m: string, i: { text: string[] }) => ({ data: i.text.map(() => [1, 0, 0]) }),
        },
        POLICY_INDEX: { upsert: async (v: unknown[]) => void upserts.push(v) },
      } as unknown as import('../src/env').Env;
      const post = (body: unknown, token?: string) =>
        app.request(
          '/v1/policy/reindex',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify(body),
          },
          env,
        );
      expect((await post({ docs: [] })).status).toBe(401);
      expect((await post({ docs: [] }, 'ci')).status).toBe(400);
      expect((await post({ docs: [{ docType: 'contract', markdown: 'x' }] }, 'ci')).status).toBe(
        400,
      );
      const r = await post({ docs: [{ docType: 'policy', markdown: POLICY }] }, 'ci');
      expect(r.status).toBe(202);
      expect(await r.json()).toEqual({ chunks: 3 });
      expect(upserts.flat()).toHaveLength(3);
    } finally {
      await t2.dispose();
    }
  });
});
