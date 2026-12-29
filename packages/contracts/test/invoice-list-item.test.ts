import { describe, expect, it } from 'vitest';
import { InvoiceListItem } from '../src';

const row = {
  id: 'inv_1',
  docId: 'doc_1',
  filename: 'c_0001__invoice_1.pdf',
  invoiceNumber: null,
  vendorName: null,
  supplierName: null,
  invoiceDate: null,
  totalPaise: null,
  status: 'received',
  amountAtRiskPaise: 0,
  exceptionCodes: [],
  requiredRole: null,
  autoApproved: false,
  updatedAt: 1,
};

describe('InvoiceListItem', () => {
  it('accepts a freshly received invoice with every header field null', () => {
    expect(InvoiceListItem.parse(row)).toEqual(row);
  });
  it('rejects a float total (money is integer paise) and an unknown status', () => {
    expect(InvoiceListItem.safeParse({ ...row, totalPaise: 10.5 }).success).toBe(false);
    expect(InvoiceListItem.safeParse({ ...row, status: 'done' }).success).toBe(false);
  });
  it('rejects a missing field rather than defaulting it', () => {
    const { filename: _omit, ...rest } = row;
    expect(InvoiceListItem.safeParse(rest).success).toBe(false);
  });
});

describe('InvoiceListItem.autoApproved', () => {
  it('is required: a client must be able to tell an auto-approval from a person', () => {
    const { autoApproved: _omit, ...rest } = row;
    expect(InvoiceListItem.safeParse(rest).success).toBe(false);
  });
});

describe('InvoiceListItem.supplierName', () => {
  it('carries the printed seller name beside the master vendor name, or null', () => {
    expect(InvoiceListItem.parse({ ...row, supplierName: 'Choudhury Distribs' }).supplierName).toBe(
      'Choudhury Distribs',
    );
  });
  it('is required (null when nothing was extracted), never defaulted', () => {
    const { supplierName: _omit, ...rest } = row;
    expect(InvoiceListItem.safeParse(rest).success).toBe(false);
  });
});
