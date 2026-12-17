import { z } from 'zod';
import { Role } from './policy';

export const InvoiceStatus = z.enum([
  'received',
  'extracted',
  'validated',
  'matched',
  'ready',
  'exception',
  'on_hold',
  'approved',
  'rejected',
  'failed',
]);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

/** One row of `GET /v1/batches/:id/invoices`. Header fields are null until extraction has run. */
export const InvoiceListItem = z.object({
  id: z.string().min(1),
  docId: z.string().min(1),
  filename: z.string().min(1),
  invoiceNumber: z.string().nullable(),
  vendorName: z.string().nullable(),
  invoiceDate: z.string().nullable(),
  totalPaise: z.number().int().nullable(),
  status: InvoiceStatus,
  amountAtRiskPaise: z.number().int().nonnegative(),
  exceptionCodes: z.array(z.string()),
  requiredRole: Role.nullable(),
  updatedAt: z.number().int(),
});
export type InvoiceListItem = z.infer<typeof InvoiceListItem>;
