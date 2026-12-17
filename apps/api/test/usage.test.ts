import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EmbeddingCache, textHash } from '../src/embeddings/cache';
import { recordUsage, usageOn } from '../src/usage';
import { openDb } from './helpers/d1';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

const LITE = 'gemini-3.5-flash-lite';
const ms = (iso: string) => Date.parse(iso);

describe('model_usage: daily counters keyed by Pacific date', () => {
  it('counts requests and tokens per model per day with one row each', async () => {
    const a = ms('2026-12-17T10:00:00Z'); // 02:00 on 17 Dec in Pacific
    await recordUsage(t.db, { model: LITE, at: a, inputTokens: 100, outputTokens: 10 });
    await recordUsage(t.db, { model: LITE, at: a + 5_000, inputTokens: 200, outputTokens: 20 });
    await recordUsage(t.db, { model: 'gemini-3.8-flash', at: a, inputTokens: 5, outputTokens: 1 });
    expect(await usageOn(t.db, LITE, '2026-12-17')).toEqual({
      requests: 2,
      inputTokens: 300,
      outputTokens: 30,
    });
    expect((await usageOn(t.db, 'gemini-3.8-flash', '2026-12-17')).requests).toBe(1);
    const rowCount = await t.d1
      .prepare(`SELECT COUNT(*) AS n FROM model_usage WHERE pacific_date = '2026-12-17'`)
      .first<{ n: number }>();
    expect(rowCount?.n).toBe(2);
  });

  it('starts a new count at midnight Pacific, not at midnight UTC', async () => {
    await recordUsage(t.db, { model: LITE, at: ms('2026-12-18T07:59:59Z') }); // 23:59:59 on 17 Dec
    await recordUsage(t.db, { model: LITE, at: ms('2026-12-18T08:00:00Z') }); // 00:00:00 on 18 Dec
    expect((await usageOn(t.db, LITE, '2026-12-17')).requests).toBe(3);
    expect((await usageOn(t.db, LITE, '2026-12-18')).requests).toBe(1);
  });

  it('reports zero for a model and day with no calls', async () => {
    expect(await usageOn(t.db, LITE, '2020-01-01')).toEqual({
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
    });
  });

  it('does not lose counts when calls are recorded at the same moment', async () => {
    const at = ms('2026-12-20T12:00:00Z');
    await Promise.all(Array.from({ length: 20 }, () => recordUsage(t.db, { model: LITE, at })));
    expect((await usageOn(t.db, LITE, '2026-12-20')).requests).toBe(20);
  });
});

describe('embedding_cache', () => {
  const model = '@cf/baai/bge-base-en-v1.5';
  const vector = (seed: number) => Float32Array.from({ length: 768 }, (_, i) => Math.sin(i + seed));

  it('hashes text the same way every time and differently for different text', async () => {
    expect(await textHash('Laptop L5440')).toBe(await textHash('Laptop L5440'));
    expect(await textHash('Laptop L5440')).not.toBe(await textHash('Laptop L7440'));
    expect(await textHash('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('returns exactly the 768 floats that were stored, and null for a miss', async () => {
    const cache = new EmbeddingCache(t.db);
    const h = await textHash('Laptop L5440');
    expect(await cache.get(h, model)).toBeNull();
    await cache.put(h, model, vector(1));
    const back = await cache.get(h, model);
    expect(back).toBeInstanceOf(Float32Array);
    expect(back?.length).toBe(768);
    expect(Array.from(back ?? [])).toEqual(Array.from(vector(1)));
  });

  it('is keyed by text and model, and a second put replaces the first', async () => {
    const cache = new EmbeddingCache(t.db);
    const h = await textHash('Toner 79A');
    await cache.put(h, model, vector(1));
    await cache.put(h, model, vector(2));
    await cache.put(h, 'other-model', vector(3));
    expect(Array.from((await cache.get(h, model)) ?? [])).toEqual(Array.from(vector(2)));
    expect(Array.from((await cache.get(h, 'other-model')) ?? [])).toEqual(Array.from(vector(3)));
    const n = await t.d1
      .prepare('SELECT COUNT(*) AS n FROM embedding_cache WHERE text_hash = ?1')
      .bind(h)
      .first<{ n: number }>();
    expect(n?.n).toBe(2);
  });
});
