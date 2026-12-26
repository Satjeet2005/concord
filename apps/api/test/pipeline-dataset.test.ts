import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MastersImport } from '@concord/contracts';
import type { ParsedDocument } from '@concord/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fixture from '../../../packages/core/test/fixtures/evaluate-dev.json';
import { makeDb } from '../src/db/client';
import type { InvoiceLabel } from '../src/extract/accuracy';
import { oracleModel } from '../src/extract/oracle';
import { memorySink } from '../src/llm';
import { importMasters } from '../src/masters/import';
import { parseBytes } from '../src/parse/parse-document';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import { routePolicy, taxRoundingPaise } from '../src/pipeline/policy';
import { reconcileBatch } from '../src/pipeline/runner';
import type { PipelineDeps } from '../src/pipeline/types';
import { sha256HexBytes } from '../src/security';
import { D1BlobStore } from '../src/storage';
import { openDb } from './helpers/d1';
import { noPacing } from './helpers/models';
import { FakeSteps } from './helpers/steps';

/**
 * T-19 Done-when, through the real pipeline: all 160 dev invoices go through parse, extract (the
 * oracle model answers from the labels, so extraction is perfect and this isolates matching and
 * routing), the match and route steps and D1, with the dev masters loaded. Every invoice must
 * reach its labelled status with exactly its labelled exceptions; so exception recall and
 * precision are 1 and there is no false approval. Needs the rendered dev PDFs (not in git), so it
 * skips when they are absent; `REQUIRE_DEV_PDFS=1` turns that into a failure (the datagen-full job).
 */
const dir = process.env.DEV_SPLIT_DIR ?? join(import.meta.dirname, '../../../datagen/out/dev');
const have = existsSync(join(dir, 'docs'));
if (!have && process.env.REQUIRE_DEV_PDFS === '1') throw new Error(`${dir}/docs is missing`);

type Row = { id: string; expected: Array<[string, string]>; expectedRoute: string };
const rows = new Map<string, Row>(
  (fixture as unknown as { cases: Array<{ caseId: string; invoices: Row[] }> }).cases.flatMap((c) =>
    c.invoices.map((r): [string, Row] => [`${c.caseId}/${r.id}`, r]),
  ),
);

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  if (have) t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

// REPLAY_REPORTS=report1.json,report2.json: answer from the model output those eval reports stored
// (so a real extraction run goes through the real pipeline for free). The gate then is no false
// approval and exception recall of at least 0.90, not the exact labels.
const replay = new Map<string, { first: unknown[]; repair: unknown[] | null }>();
for (const f of (process.env.REPLAY_REPORTS ?? '').split(',').filter(Boolean)) {
  const rep = JSON.parse(readFileSync(f, 'utf8')) as {
    results: Array<{
      caseId: string;
      docFile: string;
      raw?: { first: unknown[]; repair: unknown[] | null };
    }>;
  };
  for (const r of rep.results) if (r.raw) replay.set(`${r.caseId}/${r.docFile}`, r.raw);
}

const NOW = Date.UTC(2026, 11, 20, 6, 0, 0);

describe.skipIf(!have)('the pipeline on all 160 dev invoices', () => {
  it('routes every invoice to its labelled status with exactly its labelled exceptions', async () => {
    const db = makeDb(t.d1);
    const read = (n: string) => JSON.parse(readFileSync(join(dir, 'masters', n), 'utf8'));
    const vendors = read('vendors.json') as unknown[];
    const pos = read('purchase_orders.json') as Array<{ id: string }>;
    const grns = read('grns.json') as Array<{ po_id: string }>;
    for (let i = 0; i < vendors.length; i += 20) {
      await importMasters(db, MastersImport.parse({ vendors: vendors.slice(i, i + 20) }), 'pepper');
    }
    for (let i = 0; i < pos.length; i += 10) {
      const slice = pos.slice(i, i + 10);
      const ids = new Set(slice.map((p) => p.id));
      await importMasters(
        db,
        MastersImport.parse({
          purchase_orders: slice,
          grns: grns.filter((g) => ids.has(g.po_id)),
        }),
        'pepper',
      );
    }

    // one batch with every invoice; the oracle answers from the label of the file named in the prompt
    const blobs = new D1BlobStore(t.d1);
    const byContent = new Map<string, { doc: ParsedDocument; label: InvoiceLabel }>();
    const ex = new UnpdfExtractor();
    await t.d1
      .prepare(
        "INSERT INTO batches (id, source, status, created_at) VALUES ('bat_dev','upload','processing',?1)",
      )
      .bind(NOW)
      .run();
    const docOf = new Map<string, string>();
    const keyOf = new Map<string, string>();
    for (const f of readdirSync(join(dir, 'labels')).sort()) {
      const lab = JSON.parse(readFileSync(join(dir, 'labels', f), 'utf8')) as {
        caseId: string;
        invoices: Array<{ docFile: string } & InvoiceLabel>;
      };
      for (const inv of lab.invoices) {
        const bytes = new Uint8Array(readFileSync(join(dir, 'docs', lab.caseId, inv.docFile)));
        const sha = await sha256HexBytes(bytes);
        const docId = `doc_${lab.caseId}_${inv.docFile}`;
        docOf.set(docId, `${lab.caseId}/${inv.docFile}`);
        const p = await parseBytes(docId, bytes, ex);
        if (!p.ok) throw new Error(`${docId}: ${p.reason}`);
        byContent.set(sha.slice(0, 16), { doc: p.doc, label: inv });
        keyOf.set(sha.slice(0, 16), `${lab.caseId}/${inv.docFile}`);
        await blobs.put(`pdf/${docId}`, bytes, { kind: 'pdf' });
        await t.d1
          .prepare(
            "INSERT INTO documents (id, batch_id, filename, sha256, blob_key, created_at) VALUES (?1,'bat_dev',?2,?3,?4,?5)",
          )
          .bind(docId, inv.docFile, sha, `pdf/${docId}`, NOW)
          .run();
      }
    }
    const model = {
      ...oracleModel(() => undefined),
      doGenerate: async (o: Parameters<ReturnType<typeof oracleModel>['doGenerate']>[0]) => {
        const promptText = JSON.stringify(o.prompt);
        if (promptText.includes('<facts>')) {
          // The exception agent: a verifiable stand-in with no numbers, citing each rule's own clause.
          const entries = [
            ...promptText.matchAll(
              /exceptionId: (\w+)\\ncode: \w+ \(\w+\)\\nsubject: [^\\]*\\nrule clause: ([A-Z]+-[\d.]+)/g,
            ),
          ].map((m) => ({
            exceptionId: m[1],
            summary: 'A person needs to look at this.',
            suggestedAction: 'hold',
            citations: [{ kind: 'clause', clauseId: m[2] }],
          }));
          const base = await oracleModel(() => undefined).doGenerate(o);
          return {
            ...base,
            content: [{ type: 'text' as const, text: JSON.stringify({ perException: entries }) }],
          };
        }
        const id = /sha256:([0-9a-f]{16})/.exec(promptText)?.[1] ?? '';
        const raw = replay.get(keyOf.get(id) ?? '');
        if (replay.size > 0 && raw) {
          const isRepair = JSON.stringify(o.prompt).includes('correcting some fields');
          const base = await oracleModel(() => undefined).doGenerate(o);
          const entries = isRepair ? (raw.repair ?? []) : raw.first;
          return {
            ...base,
            content: [{ type: 'text' as const, text: JSON.stringify({ entries }) }],
          };
        }
        return oracleModel(() => byContent.get(id)).doGenerate(o);
      },
    } as unknown as ReturnType<typeof oracleModel>;
    const deps: PipelineDeps = {
      db,
      blobs,
      extractor: ex,
      llm: {
        models: noPacing(),
        prices: null,
        resolve: () => ({ model }),
        sink: memorySink(),
        sleep: async () => {},
      },
      policy: { taxRoundingPaise },
      routePolicy,
      pepper: 'pepper',
      now: () => NOW,
      report: () => {},
    };
    const state = await reconcileBatch(deps, new FakeSteps(), 'bat_dev');
    expect(state.status).toBe('done');

    const inv = await t.d1
      .prepare('SELECT id, doc_id, status FROM invoices')
      .all<{ id: string; doc_id: string; status: string }>();
    const exc = await t.d1
      .prepare('SELECT invoice_id, code, subject FROM exceptions')
      .all<{ invoice_id: string; code: string; subject: string }>();
    const got = new Map<string, string[]>();
    for (const e of exc.results) {
      got.set(e.invoice_id, [...(got.get(e.invoice_id) ?? []), `${e.code}|${e.subject}`]);
    }
    const wrongRoute: string[] = [];
    const wrongCodes: string[] = [];
    const falseApprovals: string[] = [];
    let missed = 0;
    let labelled = 0;
    for (const r of inv.results) {
      const key = docOf.get(r.doc_id) ?? '';
      const want = rows.get(key);
      if (!want) throw new Error(`no label for ${key}`);
      const have = (got.get(r.id) ?? []).sort();
      const need = want.expected.map(([c, s]) => `${c}|${s}`).sort();
      labelled += need.length;
      missed += need.filter((x) => !have.includes(x)).length;
      if (JSON.stringify(have) !== JSON.stringify(need))
        wrongCodes.push(`${key}: want ${need} got ${have}`);
      const routed = r.status === 'approved' ? 'ready' : r.status;
      if (routed !== want.expectedRoute)
        wrongRoute.push(`${key}: want ${want.expectedRoute} got ${r.status}`);
      if ((r.status === 'ready' || r.status === 'approved') && want.expectedRoute !== 'ready')
        falseApprovals.push(key);
    }
    expect(inv.results).toHaveLength(160);
    expect(falseApprovals).toEqual([]);
    expect(1 - missed / labelled).toBeGreaterThanOrEqual(0.9);
    if (replay.size === 0) {
      expect(wrongCodes).toEqual([]);
      expect(wrongRoute).toEqual([]);
    } else {
      console.log(
        `replay: recall ${(1 - missed / labelled).toFixed(3)}, wrong routes ${wrongRoute.length}, false approvals ${falseApprovals.length}`,
      );
    }
  }, 600_000);
});
