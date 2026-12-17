/** Normalised input and output shared by every rule. Money is integer paise, quantity milli-units, rates basis points. */

export type NormLine = {
  readonly lineNo: number;
  readonly qtyMilli: number;
  readonly unitPricePaise: number;
  readonly taxablePaise: number;
  readonly gstRateBp: number;
  readonly taxPaise: number;
  readonly cgstPaise: number;
  readonly sgstPaise: number;
  readonly igstPaise: number;
};

export type NormInvoice = {
  /** ISO date `YYYY-MM-DD`. */
  readonly invoiceDate: string;
  readonly supplierGstin: string;
  readonly buyerGstin: string | null;
  /** Two-digit state code. */
  readonly placeOfSupply: string;
  readonly taxablePaise: number;
  readonly cgstPaise: number;
  readonly sgstPaise: number;
  readonly igstPaise: number;
  readonly totalPaise: number;
  readonly lines: readonly NormLine[];
};

export type Severity = 'block' | 'review';

/** What every rule returns: the PRD's `{ code, subject, severity, facts, amountAtRiskPaise }`. */
export type RuleException = {
  readonly code: string;
  /** `invoice`, `line:N` or `field:name`. Unique with `code` per invoice. */
  readonly subject: string;
  readonly severity: Severity;
  readonly facts: Readonly<Record<string, number | string>>;
  readonly amountAtRiskPaise: number;
};

/** Total GST billed: the header figures, or the line taxes when the header printed none. */
export function totalGstPaise(inv: NormInvoice): number {
  const header = inv.cgstPaise + inv.sgstPaise + inv.igstPaise;
  return header > 0 ? header : inv.lines.reduce((n, l) => n + l.taxPaise, 0);
}
