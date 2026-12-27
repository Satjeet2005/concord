/**
 * One invoice in, its exceptions out: every catalogue code that `packages/core` decides, with the
 * suppression rules applied. Pure: the caller supplies the PO, receipts, vendor master, earlier
 * invoices and running totals, and takes the result.
 */

import {
  type InvLine,
  type LineMatch,
  matchLines,
  type PoLine,
  type Similarity,
} from '../matching/match';
import { convertToPoUnits } from '../matching/units';
import { mulDivRoundHalfUp } from '../money';
import { gstinInvalid, type TotalField, taxMathError, taxTypeMismatch } from './gst';
import { gstRateChecks } from './implied-rate';
import type { NormInvoice, NormLine, RuleException } from './types';

export type EvalLine = NormLine & {
  readonly sku: string | null;
  readonly hsn: string | null;
  readonly description: string;
  readonly uom: string | null;
};

export type EvalInvoice = {
  /** Orders invoices that share a date: (invoice_date, id). */
  readonly id: string;
  /** Already normalised (`normaliseInvoiceNumber`). */
  readonly invoiceNumber: string;
  readonly poNumber: string | null;
  /** Hash of the printed bank account, or null when none was read. */
  readonly bankHash: string | null;
  readonly invoice: Omit<NormInvoice, 'lines'> & { readonly lines: readonly EvalLine[] };
  /** Line fields that failed grounding (FIELD_UNVERIFIED); they suppress that line's price and quantity codes. */
  readonly unverified?: ReadonlyArray<{ readonly lineNo: number; readonly field: 'qty' | 'price' }>;
  /** Header totals that failed grounding; the TAX_MATH_ERROR checks that read them are skipped. */
  readonly unverifiedTotals?: ReadonlyArray<TotalField>;
  readonly rejected?: boolean;
  /**
   * False when the invoice prints no GST rate per line (the tally layout): the rate rules then work
   * from the tax total (decision 0026). Default true.
   */
  readonly ratesPrinted?: boolean;
};

export type PoInput = {
  readonly poNumber: string;
  readonly vendorGstin: string;
  readonly lines: ReadonlyArray<PoLine & { readonly gstRateBp: number }>;
  /** PO line number to accepted-to-date: received minus rejected, summed over GRNs. */
  readonly acceptedByLine: Readonly<Record<number, number>>;
};

/** The policy values the rules read (PRD policy JSON); none of them is a constant. */
export type EvalPolicy = {
  readonly priceTolerancePct: number;
  readonly qtyOverReceivedMilli: number;
  readonly taxRoundingPaise: number;
  readonly duplicateWindowDays: number;
};

export type EvalEnv = {
  /** The invoice's PO, or `null` when the number is blank or not in the master. */
  readonly po: PoInput | null;
  /** Vendor master by GSTIN. */
  readonly vendors: Readonly<Record<string, { readonly bankHash: string }>>;
  readonly policy: EvalPolicy;
  readonly cosine?: Similarity;
};

export type DupCandidate = {
  readonly id: string;
  readonly invoiceDate: string;
  readonly invoiceNumber: string;
  readonly totalPaise: number;
  readonly lineKeys: readonly string[];
};

export type EvalState = {
  /** PO line number to quantity billed on earlier non-rejected invoices, in PO units. */
  readonly billed: Readonly<Record<number, number>>;
  /** Earlier non-rejected invoices from the same vendor. */
  readonly earlier: readonly DupCandidate[];
};

export type EvalResult = {
  readonly exceptions: RuleException[];
  readonly matches: LineMatch[];
  /** What this invoice adds to the running totals, by PO line, in PO units. */
  readonly billedDelta: Record<number, number>;
  /** By invoice line number: what had been billed on earlier invoices and accepted on receipts when this line was checked, in PO units. */
  readonly toDate: Record<number, { readonly billedMilli: number; readonly acceptedMilli: number }>;
  /** Set when a check could not run, e.g. `rate check not evaluated (too many lines)`. */
  readonly notEvaluated?: string;
};

export function lineKey(l: { sku: string | null; description: string }): string {
  const sku = (l.sku ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return sku !== '' ? sku : l.description.trim().toLowerCase();
}

export function toDupCandidate(inv: EvalInvoice): DupCandidate {
  return {
    id: inv.id,
    invoiceDate: inv.invoice.invoiceDate,
    invoiceNumber: inv.invoiceNumber,
    totalPaise: inv.invoice.totalPaise,
    lineKeys: inv.invoice.lines.map(lineKey),
  };
}

const dayNumber = (iso: string): number => {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

function findDuplicate(
  inv: EvalInvoice,
  earlier: readonly DupCandidate[],
  windowDays: number,
): { of: DupCandidate; rule: 'NUMBER' | 'CONTENT' } | null {
  const mine = new Set(inv.invoice.lines.map(lineKey));
  for (const e of earlier) {
    if (e.invoiceNumber === inv.invoiceNumber) return { of: e, rule: 'NUMBER' };
    const days = Math.abs(dayNumber(inv.invoice.invoiceDate) - dayNumber(e.invoiceDate));
    const theirs = new Set(e.lineKeys);
    let inter = 0;
    for (const k of mine) if (theirs.has(k)) inter++;
    const union = mine.size + theirs.size - inter;
    const totalClose = Math.abs(inv.invoice.totalPaise - e.totalPaise) * 100 <= e.totalPaise;
    if (totalClose && days <= windowDays && union > 0 && inter * 10 >= 8 * union) {
      return { of: e, rule: 'CONTENT' };
    }
  }
  return null;
}

export function evaluateInvoice(env: EvalEnv, inv: EvalInvoice, state: EvalState): EvalResult {
  const { po, policy } = env;
  const doc = inv.invoice;
  const out: RuleException[] = [];
  const add = (e: RuleException) => out.push(e);

  // identity and vendor
  const gstinFindings = gstinInvalid(doc);
  out.push(...gstinFindings);
  const supplierInvalid = gstinFindings.some((e) => e.subject === 'field:supplier_gstin');
  if (!supplierInvalid) {
    const notInMaster = !(doc.supplierGstin in env.vendors);
    const notPoVendor = po !== null && doc.supplierGstin !== po.vendorGstin;
    if (notInMaster || notPoVendor) {
      add({
        code: 'VENDOR_MISMATCH',
        subject: 'invoice',
        severity: 'block',
        facts: {
          supplierGstin: doc.supplierGstin,
          reason: notInMaster ? 'NOT_IN_MASTER' : 'NOT_PO_VENDOR',
        },
        amountAtRiskPaise: doc.totalPaise,
      });
    }
  }
  if (po === null) {
    add({
      code: 'NO_PO',
      subject: 'invoice',
      severity: 'block',
      facts: { poNumber: inv.poNumber ?? '' },
      amountAtRiskPaise: doc.totalPaise,
    });
  }
  const master = env.vendors[po !== null ? po.vendorGstin : doc.supplierGstin];
  if (inv.bankHash !== null && master !== undefined && inv.bankHash !== master.bankHash) {
    add({
      code: 'BANK_CHANGED',
      subject: 'invoice',
      severity: 'block',
      facts: {},
      amountAtRiskPaise: doc.totalPaise,
    });
  }

  // arithmetic and tax
  out.push(
    ...taxMathError(doc, policy.taxRoundingPaise, new Set(inv.unverifiedTotals ?? [])),
    ...taxTypeMismatch(doc),
  );

  const dup = findDuplicate(inv, state.earlier, policy.duplicateWindowDays);
  if (dup !== null) {
    add({
      code: 'DUPLICATE_INVOICE',
      subject: 'invoice',
      severity: 'block',
      facts: { duplicateOf: dup.of.id, rule: dup.rule },
      amountAtRiskPaise: doc.totalPaise,
    });
  }

  // matching and per-line checks
  let matches: LineMatch[] = [];
  const billedDelta: Record<number, number> = {};
  const toDate: Record<number, { billedMilli: number; acceptedMilli: number }> = {};
  const poRates: Record<number, number> = {};
  if (po !== null) {
    const poLines: readonly PoLine[] = po.lines;
    const invLines: InvLine[] = doc.lines.map((l) => ({
      lineNo: l.lineNo,
      sku: l.sku,
      hsn: l.hsn,
      description: l.description,
      uom: l.uom,
      qtyMilli: l.qtyMilli,
      unitPricePaise: l.unitPricePaise,
    }));
    matches = matchLines(invLines, poLines, env.cosine ? { cosine: env.cosine } : {});
    const running: Record<number, number> = { ...state.billed };
    const tolBp = Math.round(policy.priceTolerancePct * 100);
    const unverified = new Set((inv.unverified ?? []).map((u) => u.lineNo));

    for (const m of matches) {
      const line = doc.lines.find((l) => l.lineNo === m.invoiceLineNo);
      const poLine = po.lines.find((l) => l.lineNo === m.poLineNo);
      if (line === undefined) continue;
      const subject = `line:${line.lineNo}`;
      const conv = poLine ? convertToPoUnits(line, poLine) : null;
      if (poLine === undefined || m.poLineNo === null || conv === null) {
        add({
          code: 'UNMATCHED_LINE',
          subject,
          severity: 'review',
          facts: {
            bestScorePpm: m.scorePpm,
            reason: poLine && conv === null ? 'UNIT_UNCONVERTIBLE' : 'BELOW_FLOOR',
          },
          amountAtRiskPaise: line.taxablePaise + line.taxPaise,
        });
        continue;
      }
      poRates[line.lineNo] = poLine.gstRateBp;
      const skipQtyAndPrice = unverified.has(line.lineNo);

      const priceGap = Math.abs(conv.unitPricePaise - poLine.unitPricePaise);
      if (!skipQtyAndPrice && priceGap * 10_000 > tolBp * poLine.unitPricePaise) {
        const net = mulDivRoundHalfUp(priceGap, conv.qtyMilli, 1000);
        add({
          code: 'PRICE_VARIANCE',
          subject,
          severity: 'review',
          facts: {
            invoicePricePaise: conv.unitPricePaise,
            poPricePaise: poLine.unitPricePaise,
            qtyMilli: conv.qtyMilli,
            tolerancePct: policy.priceTolerancePct,
          },
          amountAtRiskPaise: net + mulDivRoundHalfUp(net, line.gstRateBp, 10_000),
        });
      }

      const billed = running[poLine.lineNo] ?? 0;
      const accepted = po.acceptedByLine[poLine.lineNo] ?? 0;
      const total = billed + conv.qtyMilli;
      if (dup === null) {
        // (a duplicate's lines were already billed: no receipt or quantity codes)
        let overReceived = false;
        if (accepted === 0) {
          add({
            code: 'NO_RECEIPT',
            subject,
            severity: 'review',
            facts: { poLineNo: poLine.lineNo },
            amountAtRiskPaise: 0,
          });
        } else if (!skipQtyAndPrice && total > accepted + policy.qtyOverReceivedMilli) {
          overReceived = true;
          const excess = Math.min(conv.qtyMilli, total - accepted);
          const net = mulDivRoundHalfUp(excess, conv.unitPricePaise, 1000);
          add({
            code: 'QTY_OVER_RECEIVED',
            subject,
            severity: 'block',
            facts: {
              poLineNo: poLine.lineNo,
              billedToDateMilli: billed,
              qtyMilli: conv.qtyMilli,
              acceptedMilli: accepted,
            },
            amountAtRiskPaise: net + mulDivRoundHalfUp(net, line.gstRateBp, 10_000),
          });
        }
        if (!overReceived && !skipQtyAndPrice && total > poLine.qtyMilli) {
          const excess = Math.min(conv.qtyMilli, total - poLine.qtyMilli);
          const net = mulDivRoundHalfUp(excess, conv.unitPricePaise, 1000);
          add({
            code: 'QTY_OVER_ORDERED',
            subject,
            severity: 'block',
            facts: {
              poLineNo: poLine.lineNo,
              billedToDateMilli: billed,
              qtyMilli: conv.qtyMilli,
              orderedMilli: poLine.qtyMilli,
            },
            amountAtRiskPaise: net + mulDivRoundHalfUp(net, line.gstRateBp, 10_000),
          });
        }
      }
      toDate[line.lineNo] = { billedMilli: billed, acceptedMilli: accepted };
      running[poLine.lineNo] = total;
      billedDelta[poLine.lineNo] = (billedDelta[poLine.lineNo] ?? 0) + conv.qtyMilli;
    }
  }

  // the slab check runs with or without a PO; the PO-rate comparison only for matched lines
  const rateChecks = gstRateChecks(doc, po !== null ? poRates : null, {
    ratesPrinted: inv.ratesPrinted !== false,
    tolerancePaise: policy.taxRoundingPaise,
  });
  out.push(...rateChecks.exceptions);

  const seen = new Set<string>();
  const exceptions = out
    .filter((e) => {
      const key = `${e.code}|${e.subject}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) =>
      a.code === b.code ? a.subject.localeCompare(b.subject) : a.code.localeCompare(b.code),
    );
  return {
    exceptions,
    matches,
    billedDelta,
    toDate,
    ...(rateChecks.notEvaluated ? { notEvaluated: rateChecks.notEvaluated } : {}),
  };
}

/**
 * Evaluates invoices that share a PO one at a time in (invoice_date, id) order, carrying the
 * running totals and the duplicate candidates forward. A rejected invoice is evaluated but adds
 * nothing to either.
 */
export function evaluateSequence(
  env: EvalEnv,
  invoices: readonly EvalInvoice[],
): Map<string, EvalResult> {
  const ordered = [...invoices].sort((a, b) => {
    const d = a.invoice.invoiceDate.localeCompare(b.invoice.invoiceDate);
    return d !== 0 ? d : a.id.localeCompare(b.id);
  });
  const billed: Record<number, number> = {};
  const earlier: DupCandidate[] = [];
  const results = new Map<string, EvalResult>();
  for (const inv of ordered) {
    const r = evaluateInvoice(env, inv, { billed: { ...billed }, earlier: [...earlier] });
    results.set(inv.id, r);
    if (inv.rejected !== true) {
      for (const [k, v] of Object.entries(r.billedDelta))
        billed[Number(k)] = (billed[Number(k)] ?? 0) + v;
      earlier.push(toDupCandidate(inv));
    }
  }
  return results;
}
