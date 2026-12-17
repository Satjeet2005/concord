import { z } from 'zod';

const Int = z.number().int();

/** A vendor as the generator writes it. `bank_account` is a plain synthetic number; the API hashes it. */
export const MasterVendor = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  state_code: z.string().regex(/^\d{2}$/),
  pan: z.string().min(1),
  gstin: z.string().length(15),
  bank_account: z.string().min(1),
  bank_ifsc: z.string().min(1),
});

export const MasterPoLine = z.object({
  id: z.string().min(1),
  line_no: Int.positive(),
  sku: z.string().min(1),
  hsn: z.string().min(1),
  description: z.string(),
  uom: z.string().min(1),
  pack_size_milli: Int.positive().nullable(),
  qty_milli: Int.positive(),
  unit_price_paise: Int.nonnegative(),
  gst_rate_bp: Int.nonnegative(),
});

export const MasterPo = z.object({
  id: z.string().min(1),
  po_number: z.string().min(1),
  vendor_id: z.string().min(1),
  buyer_gstin: z.string().length(15),
  po_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  total_paise: Int.nonnegative(),
  lines: z.array(MasterPoLine),
});

export const MasterGrnLine = z.object({
  id: z.string().min(1),
  po_line_id: z.string().min(1),
  qty_received_milli: Int.nonnegative(),
  qty_rejected_milli: Int.nonnegative(),
});

export const MasterGrn = z.object({
  id: z.string().min(1),
  grn_number: z.string().min(1),
  po_id: z.string().min(1),
  received_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lines: z.array(MasterGrnLine),
});

/**
 * Body of `POST /v1/masters/import`: any subset of the three lists, in the files the generator
 * writes. Parents must exist before children (vendors, then POs, then GRNs), either already in the
 * database or earlier in the same body. Unknown keys such as `case_id` are ignored.
 */
export const MastersImport = z.object({
  vendors: z.array(MasterVendor).default([]),
  purchase_orders: z.array(MasterPo).default([]),
  grns: z.array(MasterGrn).default([]),
});
export type MastersImport = z.infer<typeof MastersImport>;

/** Rows written by an import, or rows present for `GET /v1/masters/counts`. */
export const MastersCounts = z.object({
  vendors: Int.nonnegative(),
  purchaseOrders: Int.nonnegative(),
  poLines: Int.nonnegative(),
  grns: Int.nonnegative(),
  grnLines: Int.nonnegative(),
});
export type MastersCounts = z.infer<typeof MastersCounts>;
