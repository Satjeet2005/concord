/**
 * Ask Concord's answer check. The model may only quote figures a read-only tool returned, and
 * every figure must trace to a result the answer cites (PRD US-09). Pure: it takes the answer and
 * the tool results and returns the problems; the route retries once or falls back.
 */
import { canon, numbersIn } from './agent';

export interface AskResult {
  /** `r1`, `r2`, ...: assigned by the server per tool call, and returned inside `data.resultId`. */
  readonly id: string;
  readonly tool: string;
  readonly data: unknown;
}

export interface AskCitation {
  readonly resultId: string;
  readonly kind: string;
  /** An id found in the cited result: an invoice, document, exception or batch id, or the result id itself. */
  readonly id: string;
}

export interface AskAnswerT {
  readonly answer: string;
  readonly citations: readonly AskCitation[];
}

/** Every number in a result: JSON numbers, and numbers inside its strings (rupee amounts). */
function numbersOf(x: unknown, out: Set<string>): void {
  if (typeof x === 'number') {
    const c = canon(String(x));
    if (c !== null) out.add(c);
  } else if (typeof x === 'string') {
    for (const n of numbersIn(x)) out.add(n);
    // A bare numeric string such as "2000.00" is a number too.
    const c = /^\s*-?[\d,]+(\.\d+)?\s*$/.test(x) ? canon(x) : null;
    if (c !== null) out.add(c);
  } else if (Array.isArray(x)) {
    for (const v of x) numbersOf(v, out);
  } else if (x && typeof x === 'object') {
    for (const v of Object.values(x)) numbersOf(v, out);
  }
}

function strings(x: unknown, out: Set<string>): void {
  if (typeof x === 'string') out.add(x);
  else if (Array.isArray(x)) for (const v of x) strings(v, out);
  else if (x && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) {
      out.add(k);
      strings(v, out);
    }
  }
}

export function verifyAsk(a: AskAnswerT, results: readonly AskResult[]): string[] {
  const errors: string[] = [];
  const byId = new Map(results.map((r) => [r.id, r]));
  const allowed = new Set<string>();
  for (const c of a.citations) {
    const r = byId.get(c.resultId);
    if (!r) {
      errors.push(`Citation to ${c.resultId}: no tool returned a result with that id.`);
      continue;
    }
    const seen = new Set<string>();
    strings(r.data, seen);
    if (c.id !== r.id && !seen.has(c.id)) {
      errors.push(`Citation to ${c.id}: ${c.resultId} does not contain it.`);
      continue;
    }
    numbersOf(r.data, allowed);
  }
  const figures = numbersIn(a.answer);
  if (figures.length > 0 && a.citations.length === 0) {
    errors.push('The answer has figures but cites no tool result: cite the result each came from.');
  }
  for (const n of new Set(figures)) {
    if (!allowed.has(n) && a.citations.length > 0) {
      errors.push(
        `The figure ${n} is not in any result you cited. Quote figures from tool results only; do not calculate.`,
      );
    }
  }
  return errors;
}
