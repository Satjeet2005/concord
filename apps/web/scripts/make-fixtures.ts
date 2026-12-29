/**
 * Builds test/fixtures/dev.json: the data behind every screen while the API is not wired (isFixture
 * hooks). Nothing here is typed by hand except placeholder agent text:
 *   - invoices, vendors, POs and receipts come from the generator's dev split (packages/core's
 *     evaluate-dev.json, which datagen writes, plus the dev masters for vendor names);
 *   - exceptions, facts, severities, amounts at risk, statuses and required roles come from running
 *     the real `evaluateSequence` and `route` from packages/core over them with the real policy file.
 * Placeholder: `explanation`, `suggestedAction` and `citations` are written by the exception agent
 * (T-21) in the real API; here a one-line template per code stands in, and is marked as such.
 *
 *   node --import tsx scripts/make-fixtures.ts [path-to-datagen-out/dev]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  amountAtRisk,
  type EvalInvoice,
  type EvalPolicy,
  evaluateSequence,
  normaliseInvoiceNumber,
  type PoInput,
  route,
} from '@concord/core';

const root =
  process.argv[2] ?? new URL('../../../../concord/datagen/out/dev', import.meta.url).pathname;
const repo = new URL('../../../', import.meta.url).pathname;
const policy = JSON.parse(
  readFileSync(join(repo, 'apps/api/config/policy/ap_policy.json'), 'utf8'),
);
const evalFx = JSON.parse(
  readFileSync(join(repo, 'packages/core/test/fixtures/evaluate-dev.json'), 'utf8'),
) as {
  vendors: Record<string, { bankHash: string }>;
  cases: { caseId: string; injections: string[]; po: PoInput; invoices: Row[] }[];
};
const masters = JSON.parse(readFileSync(join(root, 'masters/vendors.json'), 'utf8')) as {
  gstin: string;
  name: string;
}[];
const vendorName = new Map(masters.map((v) => [v.gstin, v.name]));

type Row = {
  id: string;
  invoiceNumberRaw: string;
  poNumber: string | null;
  hasPo: boolean;
  bankHash: string | null;
  ratesPrinted: boolean;
  invoice: EvalInvoice['invoice'];
};

const evalPolicy: EvalPolicy = {
  priceTolerancePct: policy.priceTolerancePct.value,
  qtyOverReceivedMilli: policy.qtyOverReceivedMilli.value,
  taxRoundingPaise: policy.taxRoundingPaise.value,
  duplicateWindowDays: policy.duplicateWindowDays.value,
};
const routePolicy = {
  approvalMatrix: policy.approvalMatrix,
  bankChangeMinRole: policy.bankChangeMinRole,
  autoApproveBelowPaise: policy.autoApproveBelowPaise,
  receiptHoldDays: policy.receiptHoldDays,
} as Parameters<typeof route>[2];

const SOURCE: Record<string, string> = {
  PRICE_VARIANCE: policy.priceTolerancePct.source,
  QTY_OVER_RECEIVED: policy.qtyOverReceivedMilli.source,
  TAX_MATH_ERROR: policy.taxRoundingPaise.source,
  DUPLICATE_INVOICE: policy.duplicateWindowDays.source,
  NO_RECEIPT: policy.receiptHoldDays.source,
  BANK_CHANGED: policy.bankChangeMinRole.source,
};
const ACTION: Record<string, string> = {
  DUPLICATE_INVOICE: 'reject',
  PRICE_VARIANCE: 'request_credit_note',
  NO_RECEIPT: 'hold',
  GSTIN_INVALID: 'fix_field',
  BANK_CHANGED: 'hold',
};
const f = (e: { facts: Record<string, number | string> }, k: string) => String(e.facts[k] ?? '');

/** Placeholder text, one sentence per code, using only the exception's own facts. */
function sentence(code: string, facts: Record<string, number | string>): string {
  const e = { facts };
  switch (code) {
    case 'PRICE_VARIANCE':
      return `Billed ${f(e, 'invoicePricePaise')} paise a unit against ${f(e, 'poPricePaise')} on the PO, over the ${f(e, 'tolerancePct')}% tolerance.`;
    case 'QTY_OVER_RECEIVED':
      return `Billed ${f(e, 'billedToDateMilli')} before and ${f(e, 'qtyMilli')} now, but only ${f(e, 'acceptedMilli')} accepted.`;
    case 'QTY_OVER_ORDERED':
      return `Billed ${f(e, 'billedToDateMilli')} before and ${f(e, 'qtyMilli')} now, against ${f(e, 'orderedMilli')} ordered.`;
    case 'NO_RECEIPT':
      return `Nothing has been received yet on PO line ${f(e, 'poLineNo')}.`;
    case 'DUPLICATE_INVOICE':
      return `Matches an earlier invoice (${f(e, 'rule')}).`;
    case 'GSTIN_INVALID':
      return `GSTIN ${f(e, 'gstin')} is not valid: ${f(e, 'reason')}.`;
    case 'NO_PO':
      return 'No purchase order was found for this invoice, so matching was skipped.';
    default:
      return `${code.replaceAll('_', ' ').toLowerCase()}.`;
  }
}

// Ids are URL-safe (`inv_` prefix, no slash) like the API's, so they fit one route segment.
const fixtureId = (caseId: string, evalId: string) =>
  `inv_${caseId}_${evalId.replace(/\.pdf$/, '')}`;

type Item = Record<string, unknown>;
const out: {
  vendors: { gstin: string; name: string }[];
  placeholders: string[];
  invoices: { item: Item; detail: Item }[];
} = {
  placeholders: [
    'detail.header[*].raw/page/bbox/confidence/grounded',
    'detail.lines[*].fields[*].raw/page/bbox/confidence/grounded',
    'detail.lines[*].match.billedToDateMilli/acceptedToDateMilli',
    'detail.pages',
    'detail.promptVersion/holdReason/holdExpiresOn/failure',
    'detail.decisions',
    'detail.exceptions[*].explanation/suggestedAction/citations',
  ],
  vendors: [],
  invoices: [],
};
const codeCount: Record<string, number> = {};
let clean = 0;

for (const c of evalFx.cases) {
  for (const hasPo of [true, false]) {
    const rows = c.invoices.filter((r) => r.hasPo === hasPo);
    if (rows.length === 0) continue;
    const toEval = (r: Row): EvalInvoice => {
      const n = normaliseInvoiceNumber(r.invoiceNumberRaw);
      if (!n.ok) throw new Error(`unreadable invoice number ${r.invoiceNumberRaw}`);
      return {
        id: r.id,
        invoiceNumber: n.value,
        poNumber: r.poNumber,
        bankHash: r.bankHash,
        ratesPrinted: r.ratesPrinted,
        invoice: r.invoice,
      };
    };
    const results = evaluateSequence(
      { po: hasPo ? c.po : null, vendors: evalFx.vendors, policy: evalPolicy },
      rows.map(toEval),
    );
    const built = rows.map((r) => {
      const ex = results.get(r.id)?.exceptions ?? [];
      const matches = results.get(r.id)?.matches ?? [];
      const date = r.invoice.invoiceDate;
      const routed = route(
        { totalPaise: r.invoice.totalPaise, failedReason: null, receivedOn: date },
        ex,
        routePolicy,
        date,
      );
      return { r, ex, routed, matches };
    });
    const wanted = built.some(({ ex }) =>
      ex.length === 0 ? clean < 10 : ex.some((e) => (codeCount[e.code] ?? 0) < 3),
    );
    if (!wanted) continue;
    for (const { r, ex, routed, matches } of built) {
      if (ex.length === 0) clean++;
      for (const e of new Set(ex.map((x) => x.code))) codeCount[e] = (codeCount[e] ?? 0) + 1;
      const gstin = r.invoice.supplierGstin;
      const id = fixtureId(c.caseId, r.id);
      const vendor = vendorName.get(gstin) ?? null;
      const item = {
        id,
        docId: `doc_${id}`,
        filename: r.id,
        invoiceNumber: r.invoiceNumberRaw,
        vendorName: vendor,
        supplierName: vendor,
        invoiceDate: r.invoice.invoiceDate,
        totalPaise: r.invoice.totalPaise,
        status: routed.status,
        amountAtRiskPaise: amountAtRisk(r.invoice.totalPaise, ex),
        exceptionCodes: [...new Set(ex.map((e) => e.code))],
        requiredRole: routed.requiredRole,
        autoApproved: false,
        updatedAt: Date.parse(`${r.invoice.invoiceDate}T09:00:00Z`),
      };
      // PLACEHOLDERS (listed in `placeholders`): raw text, page, bbox, confidence and grounding are not
      // in the generator labels. Values (`norm`) are the real normalised values the rules ran on.
      const cv = (norm: string | number | null) => ({
        raw: norm === null ? null : String(norm),
        norm,
        page: 1,
        bbox: null,
        confidence: 0.99,
        grounded: norm !== null,
        derived: false,
        correctedBy: null,
      });
      const inv = r.invoice;
      const detail = {
        id,
        batchId: 'bat_fixture',
        docId: `doc_${id}`,
        filename: r.id,
        totalPaise: r.invoice.totalPaise,
        promptVersion: 'extract.invoice@v1',
        holdReason: routed.status === 'on_hold' ? 'AWAITING_RECEIPT' : null,
        holdExpiresOn: null,
        failure: null,
        status: routed.status,
        requiredRole: routed.requiredRole,
        amountAtRiskPaise: item.amountAtRiskPaise,
        vendor: vendor ? { id: `ven_${gstin}`, name: vendor, gstin } : null,
        po: r.poNumber ? { id: `po_${r.poNumber}`, poNumber: r.poNumber } : null,
        pages: [{ n: 1, width: 595, height: 842 }],
        header: {
          invoiceNumber: cv(r.invoiceNumberRaw),
          invoiceDate: cv(inv.invoiceDate),
          poNumber: cv(r.poNumber),
          supplierName: cv(vendor),
          supplierGstin: cv(gstin),
          buyerGstin: cv(inv.buyerGstin),
          placeOfSupply: cv(inv.placeOfSupply),
          bankAccount: cv(null),
          ifsc: cv(null),
          taxableTotal: cv(inv.taxablePaise),
          cgstTotal: cv(inv.cgstPaise),
          sgstTotal: cv(inv.sgstPaise),
          igstTotal: cv(inv.igstPaise),
          grandTotal: cv(inv.totalPaise),
        },
        lines: inv.lines.map((l) => {
          const m = matches.find((x) => x.invoiceLineNo === l.lineNo);
          return {
            lineNo: l.lineNo,
            fields: {
              description: cv(l.description),
              sku: cv(l.sku),
              hsn: cv(l.hsn),
              quantity: cv(l.qtyMilli),
              uom: cv(l.uom),
              unitPrice: cv(l.unitPricePaise),
              gstRate: cv(l.gstRateBp),
              lineTaxable: cv(l.taxablePaise),
              taxAmount: cv(l.taxPaise),
            },
            match:
              m && m.poLineNo !== null
                ? {
                    poLineNo: m.poLineNo,
                    score: m.scorePpm,
                    scoreParts: m.parts,
                    status: m.status,
                    billedToDateMilli: 0,
                    acceptedToDateMilli: 0,
                  }
                : null,
          };
        }),
        decisions: [],
        // PLACEHOLDER text, action and citations (T-21 writes the real ones); everything else is core's.
        exceptions: ex.map((e) => ({
          id: `${id}:${e.code}:${e.subject}`,
          code: e.code,
          severity: e.severity,
          subject: e.subject,
          amountAtRiskPaise: e.amountAtRiskPaise,
          facts: e.facts,
          explanation: sentence(e.code, e.facts as Record<string, number | string>),
          suggestedAction: ACTION[e.code] ?? 'hold',
          citations: [
            ...(SOURCE[e.code] ? [{ kind: 'clause', clauseId: SOURCE[e.code] }] : []),
            ...(e.subject.startsWith('line:')
              ? [{ kind: 'field', field: 'unit_price', lineNo: Number(e.subject.slice(5)) }]
              : [{ kind: 'field', field: 'invoice_number' }]),
          ],
          status: 'open',
          verified: true,
        })),
      };
      out.invoices.push({ item, detail });
    }
  }
}
// A duplicate's `facts.duplicateOf` is an evaluator id (`invoice_1.pdf`); rewrite to the fixture id.
for (const { item, detail } of out.invoices) {
  const caseId = String(item.id).split('_').slice(1, 3).join('_');
  for (const e of detail.exceptions as { facts: Record<string, number | string> }[]) {
    if (typeof e.facts.duplicateOf === 'string' && !e.facts.duplicateOf.startsWith('inv_')) {
      e.facts = { ...e.facts, duplicateOf: fixtureId(caseId, e.facts.duplicateOf) };
    }
  }
}
out.vendors = masters
  .filter((v) =>
    out.invoices.some((i) => (i.detail.vendor as { gstin: string } | null)?.gstin === v.gstin),
  )
  .map((v) => ({ gstin: v.gstin, name: v.name }));
writeFileSync(
  new URL('../test/fixtures/dev.json', import.meta.url),
  `${JSON.stringify(out, null, 1)}\n`,
);
console.log(`wrote ${out.invoices.length} invoices; codes: ${JSON.stringify(codeCount)}`);
