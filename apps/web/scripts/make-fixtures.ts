/**
 * Builds test/fixtures/dev.json from the generator's dev split (labels and masters). Nothing is typed
 * by hand: vendor names, GSTINs, invoice numbers, totals, prices and quantities all come from the
 * generator. Run it after `uv run datagen --seed 42` (it reads ../concord/datagen/out/dev by default):
 *
 *   node --import tsx scripts/make-fixtures.ts [path-to-datagen-out/dev]
 *
 * Status and amount at risk are derived here only to give the gallery realistic rows; the real values
 * come from packages/core through the API.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root =
  process.argv[2] ?? new URL('../../../../concord/datagen/out/dev', import.meta.url).pathname;
const read = <T>(p: string): T => JSON.parse(readFileSync(join(root, p), 'utf8')) as T;

type Vendor = { id: string; name: string; gstin: string };
type PoLine = {
  line_no: number;
  sku: string;
  description: string;
  unit_price_paise: number;
  qty_milli: number;
  uom: string;
  id: string;
};
type Po = { id: string; po_number: string; lines: PoLine[] };
type Grn = {
  lines: { po_line_id: string; qty_received_milli: number; qty_rejected_milli: number }[];
  case_id: string;
};
type Line = {
  lineNo: number;
  sku: string;
  description: string;
  qtyMilli: number;
  unitPricePaise: number;
  taxablePaise: number;
  gstRateBp: number;
  taxPaise: number;
};
type Label = {
  caseId: string;
  poNumber: string;
  vendorId: string;
  invoices: {
    fields: Record<string, string | number | null>;
    lines: Line[];
    expectedExceptions: { code: string; subject: string }[];
  }[];
};

const vendors = new Map(read<Vendor[]>('masters/vendors.json').map((v) => [v.id, v]));
const pos = new Map(read<Po[]>('masters/purchase_orders.json').map((p) => [p.po_number, p]));
const grns = read<Grn[]>('masters/grns.json');
const labels = readdirSync(join(root, 'labels'))
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => read<Label>(`labels/${f}`));

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

const out: {
  vendors: Vendor[];
  invoices: unknown[];
  exceptions: Record<string, unknown[]>;
} = { vendors: [], invoices: [], exceptions: {} };
const usedVendors = new Set<string>();
const seenCodes = new Set<string>();
let clean = 0;
let n = 0;

for (const l of labels) {
  l.invoices.forEach((inv, idx) => {
    const codes = [...new Set(inv.expectedExceptions.map((e) => e.code))];
    const fresh = codes.filter((c) => !seenCodes.has(c));
    const wantClean = codes.length === 0 && clean < 8;
    if (fresh.length === 0 && !wantClean) return;
    for (const c of fresh) seenCodes.add(c);
    if (codes.length === 0) clean++;
    const vendor = vendors.get(l.vendorId);
    if (!vendor) return;
    usedVendors.add(vendor.id);
    const po = pos.get(l.poNumber);
    const id = `inv_${l.caseId}_${idx + 1}`;
    const gst =
      num(inv.fields.cgst_paise) + num(inv.fields.sgst_paise) + num(inv.fields.igst_paise);
    const total = num(inv.fields.total_paise);

    const facts: unknown[] = [];
    for (const e of inv.expectedExceptions) {
      const lineNo = Number(e.subject.split(':')[1] ?? 0);
      const line = inv.lines.find((x) => x.lineNo === lineNo);
      const poLine = po?.lines.find((x) => x.line_no === (line ? line.lineNo : -1));
      const received = grns
        .filter((g) => g.case_id === l.caseId)
        .flatMap((g) => g.lines)
        .filter((g) => g.po_line_id === poLine?.id)
        .reduce((s, g) => s + g.qty_received_milli - g.qty_rejected_milli, 0);
      let f: Record<string, number | string> = {};
      let risk = 0;
      if (e.code === 'PRICE_VARIANCE' && line && poLine) {
        f = {
          poUnitPricePaise: poLine.unit_price_paise,
          invoiceUnitPricePaise: line.unitPricePaise,
          qtyMilli: line.qtyMilli,
          sku: line.sku,
        };
        risk = Math.round(((line.unitPricePaise - poLine.unit_price_paise) * line.qtyMilli) / 1000);
      } else if (
        (e.code === 'QTY_OVER_RECEIVED' || e.code === 'QTY_OVER_ORDERED') &&
        line &&
        poLine
      ) {
        f = {
          orderedMilli: poLine.qty_milli,
          acceptedMilli: received,
          billedMilli: line.qtyMilli,
          sku: line.sku,
        };
        risk = Math.round(
          (Math.max(
            0,
            line.qtyMilli - (e.code === 'QTY_OVER_RECEIVED' ? received : poLine.qty_milli),
          ) *
            line.unitPricePaise) /
            1000,
        );
      } else if (e.code === 'GST_RATE_INVALID' && line) {
        f = { gstRateBp: line.gstRateBp, sku: line.sku };
        risk = line.taxPaise;
      } else if (['TAX_TYPE_MISMATCH', 'GSTIN_INVALID', 'TAX_MATH_ERROR'].includes(e.code)) {
        f = {
          cgstPaise: num(inv.fields.cgst_paise),
          sgstPaise: num(inv.fields.sgst_paise),
          igstPaise: num(inv.fields.igst_paise),
          supplierGstin: String(inv.fields.supplier_gstin ?? ''),
        };
        risk = gst;
      } else if (
        ['NO_PO', 'VENDOR_MISMATCH', 'DUPLICATE_INVOICE', 'BANK_CHANGED'].includes(e.code)
      ) {
        f = {
          invoiceNumber: String(inv.fields.invoice_number ?? ''),
          supplierGstin: String(inv.fields.supplier_gstin ?? ''),
        };
        risk = total;
      }
      facts.push({ code: e.code, subject: e.subject, facts: f, amountAtRiskPaise: risk });
    }
    const onlyNoReceipt = codes.length > 0 && codes.every((c) => c === 'NO_RECEIPT');
    const status =
      codes.length === 0
        ? n % 3 === 0
          ? 'approved'
          : 'ready'
        : onlyNoReceipt
          ? 'on_hold'
          : 'exception';
    const atRisk = Math.min(
      total,
      facts.reduce((s, f) => s + (f as { amountAtRiskPaise: number }).amountAtRiskPaise, 0),
    );
    n++;
    out.invoices.push({
      id,
      docId: `doc_${l.caseId}_${idx + 1}`,
      filename: `invoice_${l.caseId}_${idx + 1}.pdf`,
      invoiceNumber: inv.fields.invoice_number,
      vendorName: vendor.name,
      vendorGstin: vendor.gstin,
      poNumber: l.poNumber,
      invoiceDate: inv.fields.invoice_date,
      totalPaise: total,
      status,
      amountAtRiskPaise: atRisk,
      exceptionCodes: codes,
      requiredRole:
        status === 'exception' ? (codes.includes('BANK_CHANGED') ? 'manager' : 'clerk') : null,
      updatedAt: 1_766_000_000_000 + n * 60_000,
      original:
        codes.includes('DUPLICATE_INVOICE') && idx > 0
          ? {
              invoiceNumber: l.invoices[0]?.fields.invoice_number,
              invoiceDate: l.invoices[0]?.fields.invoice_date,
              totalPaise: l.invoices[0]?.fields.total_paise,
              taxablePaise: l.invoices[0]?.fields.taxable_paise,
              bankAccount: l.invoices[0]?.fields.bank_account,
              lineCount: l.invoices[0]?.lines.length,
            }
          : null,
      lines: inv.lines,
      exceptions: facts,
    });
    for (const f of facts) {
      const code = (f as { code: string }).code;
      const list = out.exceptions[code] ?? [];
      list.push({ invoiceId: id, ...(f as object) });
      out.exceptions[code] = list;
    }
  });
}
out.vendors = [...usedVendors].map((v) => vendors.get(v) as Vendor);
writeFileSync(
  new URL('../test/fixtures/dev.json', import.meta.url),
  `${JSON.stringify(out, null, 1)}\n`,
);
console.log(
  `wrote ${out.invoices.length} invoices, ${Object.keys(out.exceptions).length} exception codes`,
);
