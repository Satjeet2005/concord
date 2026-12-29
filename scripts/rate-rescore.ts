/**
 * T-35: which stored invoices would the no-PO rate check (decision 0026, path 3) flag with the old
 * tolerance (Rs 1) and with the new bound (one paise a line, whole-rupee vendors keep Rs 1)?
 * Pure: it reads two JSON dumps of stored rows (invoices and invoice_lines, from a read-only SELECT)
 * and calls `gstRateFromTotals`. No network, no key, nothing written to any database.
 *
 *   node --import tsx scripts/rate-rescore.ts --invoices inv.json --lines lines.json --out changes.json
 *
 * Only invoices with no PO and no stored line rate go through path 3; everything else is untouched by
 * the change, so the output lists just the invoices whose answer differs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gstRateFromTotals } from '../packages/core/src/index';

const arg = (n: string) => process.argv[process.argv.indexOf(n) + 1];
const invoices = JSON.parse(readFileSync(arg('--invoices') as string, 'utf8')) as Array<{
  id: string;
  po_id: string | null;
  invoice_date: string;
  cgst_paise: number | null;
  sgst_paise: number | null;
  igst_paise: number | null;
}>;
const lines = JSON.parse(readFileSync(arg('--lines') as string, 'utf8')) as Array<{
  invoice_id: string;
  line_no: number;
  taxable_paise: number;
  gst_rate_bp: number | null;
}>;
const policy = JSON.parse(readFileSync('apps/api/config/policy/ap_policy.json', 'utf8'));
const tolerancePaise: number = policy.taxRoundingPaise.value;

const changes: Array<{ invoiceId: string; before: boolean; after: boolean }> = [];
let evaluated = 0;
for (const inv of invoices) {
  const ls = lines.filter((l) => l.invoice_id === inv.id);
  if (inv.po_id !== null || ls.length === 0 || ls.some((l) => l.gst_rate_bp !== null)) continue;
  evaluated++;
  const cgst = inv.cgst_paise ?? 0;
  const sgst = inv.sgst_paise ?? 0;
  const igst = inv.igst_paise ?? 0;
  const input = {
    invoiceDate: inv.invoice_date,
    lines: ls.map((l) => ({ lineNo: l.line_no, taxablePaise: l.taxable_paise })),
    printedTaxPaise: cgst + sgst + igst,
    poRatesBp: null,
    tolerancePaise,
  };
  // Before T-35 every invoice got the policy tolerance: that is what `wholeRupeeTax: true` gives.
  const before = gstRateFromTotals({ ...input, wholeRupeeTax: true }).exceptions.length > 0;
  const after =
    gstRateFromTotals({
      ...input,
      wholeRupeeTax: [cgst, sgst, igst].every((x) => x % 100 === 0),
    }).exceptions.length > 0;
  if (before !== after) changes.push({ invoiceId: inv.id, before, after });
}
writeFileSync(arg('--out') as string, `${JSON.stringify({ evaluated, changes }, null, 2)}\n`);
console.log(`path 3 evaluated on ${evaluated} stored invoices; ${changes.length} change`);
