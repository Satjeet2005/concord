// Usage: node scripts/check-text-layer.mjs <split folder, e.g. datagen/out/dev>
// Opens every PDF under <folder>/docs with unpdf (the parser the Worker will use) and checks:
//   1. every page has a text layer (at least 20 characters), and
//   2. every invoice's text contains its labelled invoice number and supplier GSTIN.
// Prints {"checked": n, "failures": [...]} and exits 1 when anything fails.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';

const MIN_CHARS = 20;
const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/check-text-layer.mjs <split folder>');
  process.exit(2);
}

const squash = (s) => s.replace(/\s+/g, '');
const failures = [];
let checked = 0;

for (const caseId of readdirSync(join(root, 'docs')).sort()) {
  const label = JSON.parse(readFileSync(join(root, 'labels', `${caseId}.json`), 'utf8'));
  for (const file of readdirSync(join(root, 'docs', caseId)).sort()) {
    const path = join(root, 'docs', caseId, file);
    const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
    const { text } = await extractText(pdf, { mergePages: false });
    checked += 1;
    text.forEach((page, i) => {
      if (page.replace(/\s/g, '').length < MIN_CHARS) {
        failures.push({ file: path, page: i + 1, problem: 'page has no text layer' });
      }
    });
    const inv = label.invoices.find((x) => x.docFile === file);
    if (inv) {
      const all = squash(text.join(' '));
      for (const key of ['invoice_number', 'supplier_gstin']) {
        if (!all.includes(squash(inv.fields[key]))) {
          failures.push({ file: path, problem: `${key} ${inv.fields[key]} not in text` });
        }
      }
    }
  }
}
console.log(JSON.stringify({ checked, failures }));
process.exit(failures.length ? 1 : 0);
