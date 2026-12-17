/** Line matching: score every (invoice line, PO line) pair, assign one-to-one, apply the floor. */
import { mulDivRoundHalfUp } from '../money';
import { assign } from './hungarian';
import { convertToPoUnits } from './units';

export type InvLine = {
  readonly lineNo: number;
  readonly sku: string | null;
  readonly hsn: string | null;
  readonly description: string;
  readonly uom: string | null;
  readonly qtyMilli: number;
  readonly unitPricePaise: number;
};

export type PoLine = {
  readonly lineNo: number;
  readonly sku: string | null;
  readonly hsn: string | null;
  readonly description: string;
  readonly uom: string;
  readonly packSizeMilli: number | null;
  readonly qtyMilli: number;
  readonly unitPricePaise: number;
  /** Ordered minus billed-to-date, in PO units. Supplied by the caller (running totals are T-13). */
  readonly openQtyMilli: number;
};

/** Cosine similarity of two texts in [-1, 1], injected by the caller (embeddings live outside core). */
export type Similarity = (a: string, b: string) => number;

/** Each part is an integer in 0..10000 (hundredths of a percent). */
export type ScoreParts = { code: number; desc: number; price: number; qty: number };

export type LineMatch = {
  readonly invoiceLineNo: number;
  readonly poLineNo: number | null;
  readonly status: 'matched' | 'unmatched';
  /** True when this line joined a PO line that another invoice line already holds. */
  readonly split: boolean;
  /** Weighted score in parts per million (1,000,000 is a perfect pair). */
  readonly scorePpm: number;
  readonly parts: ScoreParts;
};

/** The match floor, 0.55, in parts per million (tuned on dev; PRD step 3). */
export const MATCH_FLOOR_PPM = 550_000;

const FULL = 10_000;
const ZERO_PARTS: ScoreParts = { code: 0, desc: 0, price: 0, qty: 0 };

const normSku = (s: string | null): string => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hsn4 = (s: string | null): string => (s ?? '').replace(/\D/g, '').slice(0, 4);
const tokens = (s: string): Set<string> =>
  new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t !== ''),
  );

function jaccardBp(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  return union === 0 ? 0 : mulDivRoundHalfUp(inter, FULL, union);
}

function codePart(inv: InvLine, po: PoLine): number {
  const a = normSku(inv.sku);
  const b = normSku(po.sku);
  if (a !== '' && b !== '') return a === b ? FULL : 0;
  // the SKU is missing on one side: fall back to the first four HSN digits
  const h = hsn4(inv.hsn);
  return h.length === 4 && h === hsn4(po.hsn) ? 6_000 : 0;
}

function descPart(inv: InvLine, po: PoLine, cosine: Similarity | undefined): number {
  const j = jaccardBp(inv.description, po.description);
  if (cosine === undefined) return j;
  const rescaled = Math.max(0, (cosine(inv.description, po.description) - 0.5) / 0.5);
  return Math.max(j, Math.min(FULL, Math.round(rescaled * FULL)));
}

/** Score one pair. Parts are in 0..10000 and the weighted total is in parts per million. */
export function pairScore(
  inv: InvLine,
  po: PoLine,
  cosine?: Similarity,
): { parts: ScoreParts; scorePpm: number } {
  const converted = convertToPoUnits(inv, po);
  let price = 0;
  let qty = 0;
  if (converted !== null) {
    const diff = Math.abs(converted.unitPricePaise - po.unitPricePaise);
    if (po.unitPricePaise === 0) price = diff === 0 ? FULL : 0;
    else price = FULL - Math.min(FULL, mulDivRoundHalfUp(diff, 5 * FULL, po.unitPricePaise));
    if (converted.qtyMilli <= po.openQtyMilli) qty = FULL;
    else if (po.qtyMilli > 0) {
      qty = Math.max(
        0,
        FULL - mulDivRoundHalfUp(converted.qtyMilli - po.openQtyMilli, FULL, po.qtyMilli),
      );
    }
  }
  const parts: ScoreParts = {
    code: codePart(inv, po),
    desc: descPart(inv, po, cosine),
    price,
    qty,
  };
  const scorePpm = 35 * parts.code + 30 * parts.desc + 20 * parts.price + 15 * parts.qty;
  return { parts, scorePpm };
}

export type MatchOptions = { readonly cosine?: Similarity };

/**
 * One result per invoice line, in line-number order. Both sides are sorted by line number first,
 * so the result never depends on input order, and ties go to the lower PO line number.
 */
export function matchLines(
  invoiceLines: readonly InvLine[],
  poLines: readonly PoLine[],
  options: MatchOptions = {},
): LineMatch[] {
  const inv = [...invoiceLines].sort((a, b) => a.lineNo - b.lineNo);
  const pos = [...poLines].sort((a, b) => a.lineNo - b.lineNo);
  for (const list of [inv, pos]) {
    for (let i = 1; i < list.length; i++) {
      if (list[i]?.lineNo === list[i - 1]?.lineNo) throw new RangeError('duplicate line number');
    }
  }
  const n = Math.max(inv.length, pos.length);
  if (n === 0) return [];

  const scores = inv.map((i) => pos.map((p) => pairScore(i, p, options.cosine)));
  // cost = 1 - score, padded to a square with cost 1 (a dummy pairs at score 0)
  const cost = Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => 1_000_000 - (scores[r]?.[c]?.scorePpm ?? 0)),
  );
  const rowToCol = assign(cost);

  const results: LineMatch[] = inv.map((line, r) => {
    const c = rowToCol[r] ?? -1;
    const s = scores[r]?.[c];
    const po = pos[c];
    if (s === undefined || po === undefined) {
      return {
        invoiceLineNo: line.lineNo,
        poLineNo: null,
        status: 'unmatched',
        split: false,
        scorePpm: 0,
        parts: ZERO_PARTS,
      };
    }
    const accepted = s.scorePpm >= MATCH_FLOOR_PPM;
    return {
      invoiceLineNo: line.lineNo,
      poLineNo: accepted ? po.lineNo : null,
      status: accepted ? 'matched' : 'unmatched',
      split: false,
      scorePpm: s.scorePpm,
      parts: s.parts,
    };
  });

  // Second pass: an unmatched line with an equal SKU may join a PO line that is already taken.
  const taken = new Set(results.filter((m) => m.poLineNo !== null).map((m) => m.poLineNo));
  return results.map((m, r) => {
    if (m.status === 'matched') return m;
    const line = inv[r];
    if (line === undefined || normSku(line.sku) === '') return m;
    let best: { po: PoLine; s: { parts: ScoreParts; scorePpm: number } } | null = null;
    pos.forEach((po, c) => {
      if (!taken.has(po.lineNo) || normSku(po.sku) !== normSku(line.sku)) return;
      const s = scores[r]?.[c];
      if (s !== undefined && (best === null || s.scorePpm > best.s.scorePpm)) best = { po, s };
    });
    const joined = best as { po: PoLine; s: { parts: ScoreParts; scorePpm: number } } | null;
    return joined === null
      ? m
      : {
          invoiceLineNo: m.invoiceLineNo,
          poLineNo: joined.po.lineNo,
          status: 'matched',
          split: true,
          scorePpm: joined.s.scorePpm,
          parts: joined.s.parts,
        };
  });
}
