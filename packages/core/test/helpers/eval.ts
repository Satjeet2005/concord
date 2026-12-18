import {
  type EvalInvoice,
  type EvalLine,
  type EvalPolicy,
  gstinCheckChar,
  mulDivRoundHalfUp,
  type PoInput,
} from '../../src/index';

export const POLICY: EvalPolicy = {
  priceTolerancePct: 2,
  qtyOverReceivedMilli: 0,
  taxRoundingPaise: 100,
  duplicateWindowDays: 30,
};

export const gstin = (first14: string) => first14 + gstinCheckChar(first14);
export const SUPPLIER = '27AAPFU0939F1ZV';
export const OTHER_VENDOR = '29AAGCB7383J1Z4';
export const UNKNOWN_VENDOR = gstin('27ZZZZZ9999Z1Z');
export const BANK = 'bank-hash-supplier';
export const OTHER_BANK = 'bank-hash-other';

export const VENDORS = {
  [SUPPLIER]: { bankHash: BANK },
  [OTHER_VENDOR]: { bankHash: OTHER_BANK },
};

type LineSpec = {
  sku?: string | null;
  hsn?: string | null;
  desc?: string;
  uom?: string | null;
  qty?: number;
  price?: number;
  rate?: number;
};

/** An invoice line with its arithmetic done in exact integers (intra-state: CGST and SGST). */
export function ln(lineNo: number, s: LineSpec = {}): EvalLine {
  const qtyMilli = s.qty ?? 10_000;
  const unitPricePaise = s.price ?? 10_000;
  const gstRateBp = s.rate ?? 1800;
  const taxablePaise = mulDivRoundHalfUp(qtyMilli, unitPricePaise, 1000);
  const taxPaise = mulDivRoundHalfUp(taxablePaise, gstRateBp, 10_000);
  const cgstPaise = Math.floor(taxPaise / 2);
  return {
    lineNo,
    sku: s.sku === undefined ? `SKU${lineNo}` : s.sku,
    hsn: s.hsn === undefined ? `100${lineNo}` : s.hsn,
    description: s.desc ?? `item ${lineNo} widget`,
    uom: s.uom === undefined ? 'PCS' : s.uom,
    qtyMilli,
    unitPricePaise,
    gstRateBp,
    taxablePaise,
    taxPaise,
    cgstPaise,
    sgstPaise: taxPaise - cgstPaise,
    igstPaise: 0,
  };
}

type InvoiceSpec = {
  number?: string;
  date?: string;
  poNumber?: string | null;
  supplier?: string;
  bankHash?: string | null;
  totalDelta?: number;
  rejected?: boolean;
  unverified?: EvalInvoice['unverified'];
};

export function invoice(id: string, lines: EvalLine[], s: InvoiceSpec = {}): EvalInvoice {
  const sum = (f: (l: EvalLine) => number) => lines.reduce((n, l) => n + f(l), 0);
  const taxablePaise = sum((l) => l.taxablePaise);
  const cgstPaise = sum((l) => l.cgstPaise);
  const sgstPaise = sum((l) => l.sgstPaise);
  return {
    id,
    invoiceNumber: s.number ?? `INV${id}`,
    poNumber: s.poNumber === undefined ? 'PO1' : s.poNumber,
    bankHash: s.bankHash === undefined ? BANK : s.bankHash,
    rejected: s.rejected ?? false,
    ...(s.unverified ? { unverified: s.unverified } : {}),
    invoice: {
      invoiceDate: s.date ?? '2026-11-03',
      supplierGstin: s.supplier ?? SUPPLIER,
      buyerGstin: OTHER_VENDOR,
      placeOfSupply: (s.supplier ?? SUPPLIER).slice(0, 2), // billed intra-state, whoever the supplier is
      taxablePaise,
      cgstPaise,
      sgstPaise,
      igstPaise: 0,
      totalPaise: taxablePaise + cgstPaise + sgstPaise + (s.totalDelta ?? 0),
      lines,
    },
  };
}

type PoLineSpec = {
  lineNo: number;
  sku?: string;
  desc?: string;
  uom?: string;
  pack?: number | null;
  qty?: number;
  price?: number;
  rate?: number;
  accepted?: number;
};

export function po(specs: PoLineSpec[], vendorGstin = SUPPLIER): PoInput {
  const acceptedByLine: Record<number, number> = {};
  const lines = specs.map((s) => {
    acceptedByLine[s.lineNo] = s.accepted ?? s.qty ?? 10_000;
    return {
      lineNo: s.lineNo,
      sku: s.sku ?? `SKU${s.lineNo}`,
      hsn: `100${s.lineNo}`,
      description: s.desc ?? `item ${s.lineNo} widget`,
      uom: s.uom ?? 'PCS',
      packSizeMilli: s.pack ?? null,
      qtyMilli: s.qty ?? 10_000,
      unitPricePaise: s.price ?? 10_000,
      gstRateBp: s.rate ?? 1800,
    };
  });
  return { poNumber: 'PO1', vendorGstin, lines, acceptedByLine };
}

/** `CODE|subject` strings, sorted, for a compact comparison. */
export const codes = (r: { exceptions: ReadonlyArray<{ code: string; subject: string }> }) =>
  r.exceptions.map((e) => `${e.code}|${e.subject}`).sort();
