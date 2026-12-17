/** Unit conversion for line matching (PRD "Line matching engine", step 1). Integer math only. */
import { mulDivRoundHalfUp } from '../money';

export type UnitQty = {
  readonly uom: string | null;
  readonly qtyMilli: number;
  readonly unitPricePaise: number;
};

export type PoUnit = { readonly uom: string; readonly packSizeMilli: number | null };

export type Converted = { readonly qtyMilli: number; readonly unitPricePaise: number };

type Family = 'COUNT' | 'PACK_BOX' | 'PACK_PKT' | 'KG' | 'G' | 'L' | 'ML';

const FAMILY: Readonly<Record<string, Family>> = {
  PCS: 'COUNT',
  NOS: 'COUNT',
  EA: 'COUNT',
  BOX: 'PACK_BOX',
  PKT: 'PACK_PKT',
  KG: 'KG',
  G: 'G',
  L: 'L',
  ML: 'ML',
};

const familyOf = (uom: string): Family | null => FAMILY[uom.trim().toUpperCase()] ?? null;

/**
 * Converts an invoice line into the PO line's unit: the quantity and the unit price. A box or
 * packet holds `packSizeMilli` pieces; KG/G and L/ML scale by 1000. Returns `null` when the
 * pair cannot be converted (different families, BOX against PKT, a missing or zero pack size);
 * such a pair scores 0 on price and quantity. An unprinted invoice unit means the PO's unit.
 */
export function convertToPoUnits(line: UnitQty, po: PoUnit): Converted | null {
  const same: Converted = { qtyMilli: line.qtyMilli, unitPricePaise: line.unitPricePaise };
  if (line.uom === null || line.uom.trim() === '') return same;
  const from = familyOf(line.uom);
  const to = familyOf(po.uom);
  if (from === null || to === null) return null;
  if (from === to) return same;

  const pack = po.packSizeMilli;
  const scale = (qtyMul: number, qtyDiv: number): Converted => ({
    qtyMilli: mulDivRoundHalfUp(line.qtyMilli, qtyMul, qtyDiv),
    // the price moves the other way: dearer per bigger unit
    unitPricePaise: mulDivRoundHalfUp(line.unitPricePaise, qtyDiv, qtyMul),
  });

  if (from === 'COUNT' && (to === 'PACK_BOX' || to === 'PACK_PKT')) {
    return pack !== null && pack > 0 ? scale(1000, pack) : null;
  }
  if ((from === 'PACK_BOX' || from === 'PACK_PKT') && to === 'COUNT') {
    return pack !== null && pack > 0 ? scale(pack, 1000) : null;
  }
  if ((from === 'KG' && to === 'G') || (from === 'L' && to === 'ML')) return scale(1000, 1);
  if ((from === 'G' && to === 'KG') || (from === 'ML' && to === 'L')) return scale(1, 1000);
  return null;
}
