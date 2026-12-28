/**
 * Writes test/fixtures/viewer.json: for each fixture invoice, the generator PDF it came from and the
 * field citations (page + box, PDF points, top-left origin) that the real pipeline produces for it.
 * The path is the eval's oracle path: parse the PDF with the API's extractor, let the oracle answer
 * from the labels and cite the spans that print each value, ground it, keep the boxes. Boxes are
 * real; no model is called.
 *
 *   CONCORD_DATAGEN_OUT=../concord/datagen/out node --import tsx scripts/make-viewer-fixtures.ts
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelsConfig, PricesConfig } from '../../../packages/contracts/src/index';
import type { ParsedDocument } from '../../../packages/core/src/index';
import type { InvoiceLabel } from '../../api/src/extract/accuracy';
import { extractInvoice } from '../../api/src/extract/extract-invoice';
import { oracleModel } from '../../api/src/extract/oracle';
import type { LlmDeps } from '../../api/src/llm';
import { parseBytes } from '../../api/src/parse/parse-document';
import { UnpdfExtractor } from '../../api/src/parse/unpdf-extractor';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(here, '../../..');
const out = resolve(repo, process.env.CONCORD_DATAGEN_OUT ?? '../concord/datagen/out', 'dev');
if (!existsSync(join(out, 'labels'))) {
  console.error(`No datagen output at ${out}. Set CONCORD_DATAGEN_OUT.`);
  process.exit(1);
}
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const models = ModelsConfig.parse(readJson(join(repo, 'apps/api/config/models.default.json')));
const prices = PricesConfig.parse(readJson(join(repo, 'apps/api/config/prices.default.json')));
const policy = readJson(join(repo, 'apps/api/config/policy/ap_policy.json')) as {
  taxRoundingPaise: { value: number };
};
const fixtures = readJson(new URL('../test/fixtures/dev.json', import.meta.url).pathname) as {
  invoices: { item: { id: string; filename: string } }[];
};

let current: { doc: ParsedDocument; label: InvoiceLabel } | undefined;
const deps: LlmDeps = {
  models,
  prices,
  resolve: () => ({ model: oracleModel(() => current) }),
  sink: { log: async () => {}, requestsOn: async () => 0, recordRequest: async () => {} },
};
const primary = models.purposes.extract[0] ?? '';
models.models[primary] &&
  'rpm' in (models.models[primary] ?? {}) &&
  Object.assign(models.models[primary] as object, { rpm: 1_000_000 });

const extractor = new UnpdfExtractor();
const result: Record<string, unknown> = {};
for (const { item } of fixtures.invoices) {
  const caseId = item.id.split('_').slice(1, 3).join('_');
  const labels = readJson(join(out, 'labels', `${caseId}.json`)) as {
    layout: string;
    invoices: ({ docFile: string } & InvoiceLabel)[];
  };
  const label = labels.invoices.find((i) => i.docFile === item.filename);
  if (!label) throw new Error(`no label for ${item.id}`);
  const bytes = new Uint8Array(readFileSync(join(out, 'docs', caseId, item.filename)));
  const parsed = await parseBytes(item.id, bytes, extractor);
  if (!parsed.ok) throw new Error(`parse ${item.id}: ${parsed.reason}`);
  current = { doc: parsed.doc, label };
  const ex = await extractInvoice(deps, parsed.doc, {
    contentId: `sha256:${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`,
    stepKey: `viewer:${item.id}`,
    policy: { taxRoundingPaise: policy.taxRoundingPaise.value },
  });
  result[item.id] = {
    pdf: `${caseId}/${item.filename}`,
    layout: labels.layout,
    pages: parsed.doc.pages,
    fields: ex.fields
      .filter((f) => f.grounded && f.citation.length > 0)
      .map((f) => ({
        key: f.key,
        raw: f.raw,
        norm: f.norm,
        confidence: f.confidence,
        boxes: f.citation.map((c) => ({ page: c.page, x: c.x, y: c.y, w: c.w, h: c.h })),
      })),
  };
}
writeFileSync(
  new URL('../test/fixtures/viewer.json', import.meta.url),
  `${JSON.stringify(result)}\n`,
);
const layouts = new Set(Object.values(result).map((r) => (r as { layout: string }).layout));
console.log(`wrote ${Object.keys(result).length} invoices; layouts: ${[...layouts].join(', ')}`);
