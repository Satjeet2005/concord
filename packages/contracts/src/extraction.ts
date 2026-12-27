import { z } from 'zod';
import { Role } from './policy';

/**
 * What the model returns for one field: the value exactly as printed, the span ids it read it from
 * and its own confidence. `value` is null when the document does not show the field. Code, not the
 * model, proves the value sits in those spans (packages/core/src/ground.ts).
 */
const Cited = z.object({
  value: z.string().nullable(),
  spanIds: z.array(z.number().int()).max(6),
  confidence: z.number().min(0).max(1),
});
export type Cited = z.infer<typeof Cited>;

export const HEADER_FIELDS = [
  'invoiceNumber',
  'invoiceDate',
  'poNumber',
  'supplierName',
  'supplierGstin',
  'buyerGstin',
  'placeOfSupply',
  'bankAccount',
  'ifsc',
  'taxableTotal',
  'cgstTotal',
  'sgstTotal',
  'igstTotal',
  'grandTotal',
] as const;
export const LINE_FIELDS = [
  'description',
  'sku',
  'hsn',
  'quantity',
  'uom',
  'unitPrice',
  'gstRate',
  'lineTaxable',
  'taxAmount',
] as const;
export const HSN_FIELDS = ['hsn', 'taxable', 'rate', 'cgst', 'sgst', 'igst'] as const;

export type HeaderField = (typeof HEADER_FIELDS)[number];
export type LineField = (typeof LINE_FIELDS)[number];
export type HsnField = (typeof HSN_FIELDS)[number];

const record = <K extends readonly string[]>(keys: K) =>
  z.object(Object.fromEntries(keys.map((k) => [k, Cited])) as Record<K[number], typeof Cited>);

export const InvoiceExtraction = z.object({
  ...record(HEADER_FIELDS).shape,
  lines: z.array(record(LINE_FIELDS)).max(50),
  /** The HSN/SAC tax summary table, when the invoice prints one. */
  hsnRows: z.array(record(HSN_FIELDS)).max(20),
});
export type InvoiceExtraction = z.infer<typeof InvoiceExtraction>;

/**
 * The shape the model is asked for (prompt `extract.invoice@v2`): a flat list of entries, no
 * bounds, no nullable unions and one-letter names, because Gemini rejects the nested schema above
 * as "too many states for serving". Plain numbers and strings only; `packages/core/src/flat.ts`
 * enforces the limits (at most 6 spans, confidence 0 to 1, line numbers) and maps the list back to
 * `InvoiceExtraction`.
 */
export const FlatEntry = z.object({
  /** `invoiceNumber`, `line.sku`, `hsn.cgst` */
  f: z.string(),
  /** 0 for a header field, else the line or HSN row number */
  l: z.number(),
  /** the value as printed; "" when the invoice does not show it */
  v: z.string(),
  /** span ids it was read from */
  s: z.array(z.number()),
  /** confidence 0 to 1 */
  c: z.number(),
});
export type FlatEntry = z.infer<typeof FlatEntry>;
export const FlatAnswer = z.object({ entries: z.array(FlatEntry) });
export type FlatAnswer = z.infer<typeof FlatAnswer>;

/** One field the model is asked to read again after it failed grounding (`extract.repair@v1`). */
export const RepairOutput = z.object({
  fields: z.array(
    z.object({
      ref: z.string(),
      value: z.string().nullable(),
      spanIds: z.array(z.number().int()).max(6),
      confidence: z.number().min(0).max(1),
    }),
  ),
});
export type RepairOutput = z.infer<typeof RepairOutput>;

/** A field as the API shows it (PRD API contract). */
export const CitedValue = z.object({
  raw: z.string().nullable(),
  norm: z.union([z.string(), z.number()]).nullable(),
  page: z.number().int().nullable(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  confidence: z.number().min(0).max(1),
  grounded: z.boolean(),
  /** True when core summed it from other cited fields (an invoice-level tax total from HSN rows). */
  derived: z.boolean(),
  /** The role of the person who corrected it (T-22), else null. A corrected field never raises FIELD_UNVERIFIED. */
  correctedBy: Role.nullable().default(null),
});
export type CitedValue = z.infer<typeof CitedValue>;
