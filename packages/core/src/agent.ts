/**
 * Exception-agent verification and deterministic templates (PRD "Exception agent"). Pure: the agent
 * explains, it never decides, and nothing it writes is stored unless `verifyAgent` returns no errors.
 */
import type { Severity } from './rules/types';

export type SuggestedAction = 'approve' | 'hold' | 'reject' | 'request_credit_note' | 'fix_field';

export type AgentCitation =
  | { kind: 'field'; field: string; lineNo?: number | undefined }
  | { kind: 'clause'; clauseId: string }
  | { kind: 'po_line'; poNumber: string; lineNo: number }
  | { kind: 'grn'; grnNumber: string }
  | { kind: 'invoice'; invoiceId: string };

export type AgentEntry = {
  exceptionId: string;
  summary: string;
  suggestedAction: SuggestedAction;
  citations: AgentCitation[];
};
export type AgentResultT = { perException: AgentEntry[] };

export type AgentExceptionCtx = {
  id: string;
  code: string;
  severity: Severity;
  /** `invoice`, `line:N` or `field:name`. */
  subject: string;
  facts: Readonly<Record<string, number | string>>;
};

export type VerifyContext = {
  exceptions: readonly AgentExceptionCtx[];
  /** Invoice values a summary may quote besides the facts (raw: paise, milli-units, basis points). */
  invoiceNumbers: readonly number[];
  /** Citable fields: `name`, or `name@lineNo` for a line field. */
  fields: ReadonlySet<string>;
  /** Clauses a search tool returned in this run. A rule's own source clause is always citable. */
  clausesSeen: ReadonlySet<string>;
  /** `${poNumber}#${lineNo}` */
  poLines: ReadonlySet<string>;
  grns: ReadonlySet<string>;
  invoices: ReadonlySet<string>;
};

/** The policy clause each rule comes from (the `source` fields of the policy JSON). */
const SOURCE: Record<string, string> = {
  GSTIN_INVALID: 'AP-3.2',
  VENDOR_MISMATCH: 'AP-3.1',
  NO_PO: 'AP-3.3',
  BANK_CHANGED: 'AP-8.2',
  TAX_MATH_ERROR: 'AP-5.1',
  TAX_TYPE_MISMATCH: 'AP-5.2',
  GST_RATE_INVALID: 'AP-5.3',
  DUPLICATE_INVOICE: 'AP-6.1',
  UNMATCHED_LINE: 'AP-4.1',
  PRICE_VARIANCE: 'AP-4.2',
  QTY_OVER_RECEIVED: 'AP-4.3',
  NO_RECEIPT: 'AP-7.3',
  QTY_OVER_ORDERED: 'AP-4.4',
  FIELD_UNVERIFIED: 'AP-2.3',
};
export const sourceClause = (code: string): string => SOURCE[code] ?? 'AP-7.2';

export function allowedActions(code: string, severity: Severity): SuggestedAction[] {
  if (code === 'BANK_CHANGED') return ['hold'];
  if (code === 'DUPLICATE_INVOICE') return ['reject', 'hold'];
  const all: SuggestedAction[] = ['hold', 'reject', 'request_credit_note', 'fix_field'];
  return severity === 'block' ? all : ['approve', ...all];
}

// ---- numbers ----------------------------------------------------------------------------------

/** Canonical form: no commas, no trailing zeros ("1,000.50" and "1000.5" agree). */
export const canon = (s: string): string | null => {
  const n = Number(s.replace(/[,₹%\s]/g, '').replace(/^rs\.?/i, ''));
  if (!Number.isFinite(n)) return null;
  return String(Math.round(n * 1e6) / 1e6);
};

/** Numbers in prose: not part of an identifier, a date, a clause id or a GSTIN. */
const NUMBER = /(?<![\w.\-/#:])(?:₹|Rs\.?\s?)?\d[\d,]*(?:\.\d+)?%?(?![\w\-/#])(?!\.\d)/g;
export const numbersIn = (text: string): string[] =>
  [...text.matchAll(NUMBER)].flatMap((m) => {
    const c = canon(m[0].replace(/^Rs\.?\s?/i, ''));
    return c === null ? [] : [c];
  });

const expand = (v: number): string[] =>
  [v, v / 100, v / 1000].map((x) => String(Math.round(x * 1e6) / 1e6));

function allowedNumbers(e: AgentExceptionCtx, extra: readonly number[]): Set<string> {
  const out = new Set<string>();
  for (const v of extra) for (const s of expand(v)) out.add(s);
  for (const v of Object.values(e.facts)) {
    if (typeof v === 'number') for (const s of expand(v)) out.add(s);
    else for (const s of numbersIn(v)) out.add(s);
    if (typeof v === 'string' && /^\d+$/.test(v)) out.add(String(Number(v)));
  }
  const line = /^line:(\d+)$/.exec(e.subject);
  if (line?.[1]) out.add(String(Number(line[1])));
  return out;
}

// ---- verification -----------------------------------------------------------------------------

export function verifyAgent(result: AgentResultT, ctx: VerifyContext): string[] {
  const errors: string[] = [];
  const byId = new Map(ctx.exceptions.map((e) => [e.id, e]));
  const seen = new Map<string, number>();
  for (const en of result.perException)
    seen.set(en.exceptionId, (seen.get(en.exceptionId) ?? 0) + 1);
  for (const e of ctx.exceptions) {
    if (!seen.has(e.id)) errors.push(`No entry for exception ${e.id} (${e.code}).`);
  }
  for (const [id, n] of seen) {
    if (!byId.has(id)) errors.push(`Unknown exception id ${id}.`);
    else if (n > 1) errors.push(`More than one entry for exception ${id}.`);
  }
  for (const en of result.perException) {
    const e = byId.get(en.exceptionId);
    if (!e) continue;
    const label = `${e.code} (${e.id})`;
    const allowed = allowedNumbers(e, ctx.invoiceNumbers);
    for (const n of new Set(numbersIn(en.summary))) {
      if (!allowed.has(n)) errors.push(`${label}: the number ${n} is not in the facts.`);
    }
    if (en.citations.length === 0) errors.push(`${label}: at least one citation is needed.`);
    for (const c of en.citations) {
      if (c.kind === 'field') {
        const key = c.lineNo === undefined ? c.field : `${c.field}@${c.lineNo}`;
        if (!ctx.fields.has(key)) errors.push(`${label}: the field ${key} does not exist.`);
      } else if (c.kind === 'clause') {
        if (c.clauseId !== sourceClause(e.code) && !ctx.clausesSeen.has(c.clauseId)) {
          errors.push(
            `${label}: the clause ${c.clauseId} was not returned by a search in this run.`,
          );
        }
      } else if (c.kind === 'po_line') {
        if (!ctx.poLines.has(`${c.poNumber}#${c.lineNo}`)) {
          errors.push(`${label}: PO line ${c.poNumber} line ${c.lineNo} does not exist.`);
        }
      } else if (c.kind === 'grn') {
        if (!ctx.grns.has(c.grnNumber)) errors.push(`${label}: GRN ${c.grnNumber} does not exist.`);
      } else if (!ctx.invoices.has(c.invoiceId)) {
        errors.push(`${label}: invoice ${c.invoiceId} does not exist.`);
      }
    }
    if (!allowedActions(e.code, e.severity).includes(en.suggestedAction)) {
      errors.push(`${label}: the action ${en.suggestedAction} is not allowed for this code.`);
    }
  }
  return errors;
}

// ---- templates --------------------------------------------------------------------------------

const trim = (x: number): string => String(Math.round(x * 1e6) / 1e6);
const group = (intPart: string): string => {
  // Indian grouping: last three digits, then pairs.
  if (intPart.length <= 3) return intPart;
  const head = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${head},${intPart.slice(-3)}`;
};
const rupees = (paise: number): string => {
  const whole = Math.floor(Math.abs(paise) / 100);
  const frac = Math.abs(paise) % 100;
  return `₹${group(String(whole))}${frac === 0 ? '' : `.${String(frac).padStart(2, '0')}`}`;
};
const units = (milli: number): string => trim(milli / 1000);
const num = (v: number | string | undefined): number =>
  typeof v === 'number' ? v : Number(v ?? 0);
const str = (v: number | string | undefined): string => String(v ?? '');

export function explainTemplate(e: AgentExceptionCtx): {
  summary: string;
  suggestedAction: SuggestedAction;
  citations: AgentCitation[];
} {
  const f = e.facts;
  const line = /^line:(\d+)$/.exec(e.subject)?.[1];
  const clause: AgentCitation = { kind: 'clause', clauseId: sourceClause(e.code) };
  const done = (
    summary: string,
    suggestedAction: SuggestedAction,
    extra: AgentCitation[] = [],
  ) => ({
    summary: summary.slice(0, 280),
    suggestedAction,
    citations: [clause, ...extra],
  });
  switch (e.code) {
    case 'GSTIN_INVALID':
      return done(`GSTIN ${str(f.gstin)} is not valid (${str(f.reason)}).`, 'fix_field');
    case 'VENDOR_MISMATCH':
      return done(
        f.reason === 'NOT_IN_MASTER'
          ? `Supplier GSTIN ${str(f.supplierGstin)} is not on the vendor master.`
          : `Supplier GSTIN ${str(f.supplierGstin)} is not the vendor on the purchase order.`,
        'hold',
      );
    case 'NO_PO':
      return done(
        str(f.poNumber) === ''
          ? 'The invoice quotes no purchase order number.'
          : `Purchase order ${str(f.poNumber)} was not found.`,
        'hold',
      );
    case 'BANK_CHANGED':
      return done(
        'The bank account on the invoice differs from the vendor master. Hold until a call-back to a known vendor contact confirms it.',
        'hold',
      );
    case 'TAX_MATH_ERROR':
      return done(
        `The tax arithmetic does not add up; the largest gap is ${rupees(num(f.maxGapPaise))}.`,
        'request_credit_note',
      );
    case 'TAX_TYPE_MISMATCH':
      return done(
        `Supplier state ${str(f.supplierState)} and place of supply ${str(f.placeOfSupply)} call for a different tax type than the one charged.`,
        'request_credit_note',
      );
    case 'DUPLICATE_INVOICE':
      return done(
        f.rule === 'NUMBER'
          ? 'This invoice repeats the number of an earlier invoice from the same vendor.'
          : 'This invoice has the same vendor, a close total, a close date and mostly the same lines as an earlier one.',
        'reject',
        [{ kind: 'invoice', invoiceId: str(f.duplicateOf) }],
      );
    case 'UNMATCHED_LINE':
      return done(
        f.reason === 'UNIT_UNCONVERTIBLE'
          ? `Line ${line ?? ''} matches a PO line but its unit cannot be converted.`
          : `Line ${line ?? ''} matches no line on the purchase order.`,
        'hold',
      );
    case 'PRICE_VARIANCE':
      return done(
        `Line ${line ?? ''} is billed at ${rupees(num(f.invoicePricePaise))} per unit against ${rupees(num(f.poPricePaise))} on the PO, beyond the ${trim(num(f.tolerancePct))}% tolerance, for ${units(num(f.qtyMilli))} units.`,
        'request_credit_note',
      );
    case 'NO_RECEIPT':
      return done(
        typeof f.holdExpiredOn === 'string'
          ? `Nothing has been received on PO line ${str(f.poLineNo)}, and the receipt hold ended on ${f.holdExpiredOn}.`
          : `Nothing has been received yet on PO line ${str(f.poLineNo)}.`,
        'hold',
      );
    case 'QTY_OVER_RECEIVED':
      return done(
        `Line ${line ?? ''} bills ${units(num(f.qtyMilli))} units, but only ${units(num(f.acceptedMilli))} are accepted, with ${units(num(f.billedToDateMilli))} billed before.`,
        'hold',
      );
    case 'QTY_OVER_ORDERED':
      return done(
        `Line ${line ?? ''} bills ${units(num(f.qtyMilli))} units on top of ${units(num(f.billedToDateMilli))} billed before, above the ${units(num(f.orderedMilli))} ordered.`,
        'request_credit_note',
      );
    case 'GST_RATE_INVALID':
      return done(
        f.reason === 'PO_RATE'
          ? `Line ${line ?? ''} charges GST at ${trim(num(f.rateBp) / 100)}%, but the PO line says ${trim(num(f.poRateBp) / 100)}%.`
          : `Line ${line ?? ''} charges GST at ${trim(num(f.rateBp) / 100)}%, which is not a valid rate on ${str(f.invoiceDate)}.`,
        'request_credit_note',
      );
    case 'FIELD_UNVERIFIED':
      return done(
        `A critical value could not be verified in the PDF (${str(f.field ?? f.fields)}). Check it against the document.`,
        'fix_field',
      );
    default:
      return done(`Exception ${e.code} needs a person to look at it.`, 'hold');
  }
}
