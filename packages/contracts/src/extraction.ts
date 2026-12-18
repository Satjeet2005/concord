import { z } from 'zod';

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
});
export type CitedValue = z.infer<typeof CitedValue>;
