/**
 * T-20: index the policy and the dev contracts into the staging Vectorize index, and measure
 * recall@3 on the 30 labelled questions. Uses remote Workers AI and Vectorize through wrangler's
 * remote bindings (needs `wrangler login`; no API key). Embeddings are not cached here.
 *
 *   node --import tsx scripts/policy-rag.ts index
 *   node --import tsx scripts/policy-rag.ts eval
 */
import './net-setup';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { indexDocs, searchPolicy } from '../apps/api/src/rag/search';
import type { Embedder } from '../apps/api/src/rag/types';
import { VectorizeStore } from '../apps/api/src/rag/vectorize';

// wrangler is a dependency of apps/api only, so resolve it from there.
const wranglerPath = createRequire(join(process.cwd(), 'apps/api/package.json')).resolve(
  'wrangler',
);
const { getPlatformProxy } = (await import(
  pathToFileURL(wranglerPath).href
)) as typeof import('wrangler');

const MODEL = '@cf/baai/bge-base-en-v1.5';
const mode = process.argv[2];
const proxy = await getPlatformProxy<{ AI: Ai; POLICY_INDEX: VectorizeIndex }>({
  configPath: 'apps/api/wrangler.jsonc',
  environment: 'staging',
  persist: false,
  remoteBindings: true,
});
let calls = 0;
const embedder: Embedder = {
  model: MODEL,
  async embed(texts) {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += 100) {
      calls++;
      const r = (await proxy.env.AI.run(
        MODEL as never,
        {
          text: texts.slice(i, i + 100),
        } as never,
      )) as { data: number[][] };
      out.push(...r.data.map((v) => Float32Array.from(v)));
    }
    return out;
  },
};
const store = new VectorizeStore(proxy.env.POLICY_INDEX);
const contractsDir = 'datagen/out/dev/contracts';

try {
  if (mode === 'index') {
    const docs = [
      {
        docType: 'policy' as const,
        markdown: readFileSync('apps/api/config/policy/ap_policy.md', 'utf8'),
      },
      ...readdirSync(contractsDir).map((f) => ({
        docType: 'contract' as const,
        vendorId: f.replace('.md', ''),
        markdown: readFileSync(join(contractsDir, f), 'utf8'),
      })),
    ];
    let n = 0;
    for (let i = 0; i < docs.length; i += 5)
      n += (await indexDocs({ embedder, store }, docs.slice(i, i + 5))).chunks;
    console.log(`indexed ${n} chunks from ${docs.length} documents; ${calls} embedding calls`);
  } else if (mode === 'eval') {
    const qs = JSON.parse(
      readFileSync('apps/api/test/fixtures/policy-questions.json', 'utf8'),
    ) as Array<{
      id: string;
      question: string;
      clauseId: string;
      docType: 'policy' | 'contract';
      vendorId?: string;
    }>;
    const rows = [];
    for (const q of qs) {
      const hits = await searchPolicy({ embedder, store }, q.question, {
        docType: q.docType,
        ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      });
      rows.push({
        id: q.id,
        question: q.question,
        want: q.clauseId,
        got: hits.map((h) => `${h.clauseId}@${h.score.toFixed(3)}`),
        hit: hits.some((h) => h.clauseId === q.clauseId),
      });
    }
    const ok = rows.filter((r) => r.hit).length;
    for (const r of rows.filter((x) => !x.hit))
      console.log(`MISS ${r.id} want ${r.want} got ${r.got.join(' ')}  | ${r.question}`);
    console.log(
      `recall@3 ${(ok / rows.length).toFixed(3)} (${ok}/${rows.length}); ${calls} embedding calls`,
    );
    mkdirSync('evals/reports', { recursive: true });
    writeFileSync(
      `evals/reports/policy-recall-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
      JSON.stringify({ recallAt3: ok / rows.length, rows }, null, 1),
    );
  } else {
    console.error('usage: policy-rag.ts index|eval');
    process.exitCode = 1;
  }
} finally {
  await proxy.dispose();
}
