# Accounts payable policy: Meridian Works Private Limited

Version 2026-12-01. Synthetic document for testing.

## 1. Purpose and scope

### AP-1.1 Purpose

This policy sets how Meridian Works Private Limited (the buyer) pays supplier invoices. An invoice is paid only when it matches a purchase order and a goods receipt, and the tax on it checks out. Everything the system cannot settle by rule goes to a person. This is a synthetic document for testing.

### AP-1.2 Terms

Three-way match: invoice, purchase order (PO) and goods receipt note (GRN) agree. Accepted quantity is the quantity received minus the quantity rejected, summed over all GRNs for a PO line. Billed to date is the quantity already matched on earlier invoices for the same PO line. All money is in Indian rupees, excluding GST unless stated.

## 2. Documents and data

### AP-2.1 Documents required

Every payment needs three documents: the PO, a GRN for the goods or services, and the supplier's tax invoice. The PO and GRN come from the ERP. Only the invoice is read from a PDF.

### AP-2.2 Invoice numbers

Two invoice numbers are the same if they are equal after normalising: uppercase, remove slash, hyphen, hash and spaces, and drop leading zeros in each run of digits. INV/0042, inv-42 and #INV 42 are one number.

### AP-2.3 Fields that cannot be verified

A critical field (invoice number, date, supplier GSTIN, quantity, price, total) that cannot be found in the document, or is read with confidence under 0.80, raises `FIELD_UNVERIFIED`. A person checks it against the PDF. A value is never guessed.

## 3. Supplier and purchase order

### AP-3.1 Supplier identity

The supplier GSTIN on the invoice must be on the vendor master. When the invoice names a PO, the supplier must also be the vendor on that PO. Otherwise raise `VENDOR_MISMATCH`. An invoice with no PO is still checked against the vendor master.

### AP-3.2 GSTIN validity

A GSTIN must have 15 characters in the GST format, a state code from the GST state list, and a correct check character. Otherwise raise `GSTIN_INVALID`. This applies to the supplier and the buyer GSTIN. An invalid GSTIN also means the supplier cannot be matched, so `VENDOR_MISMATCH` is not raised for it.

### AP-3.3 Purchase order reference

Every invoice must quote a PO number that exists in the system. A missing or unknown number raises `NO_PO`. The invoice is not matched to any PO line, so price, quantity, receipt and unmatched-line checks are skipped. The GST rate, arithmetic, GSTIN, bank and supplier checks still run.

## 4. Matching

### AP-4.1 Matching invoice lines

Each invoice line must match a line on the PO by item code, description, price and quantity. Units are converted first: PCS, NOS and EA are equal; BOX and PKT use the pack size on the PO line; KG and G, and L and ML, differ by 1000. A line with no PO line to match raises `UNMATCHED_LINE`.

### AP-4.2 Price tolerance

A matched line's unit price may differ from the PO unit price by at most 2% either way. More raises `PRICE_VARIANCE`. The PO price follows the vendor's contract rate card, so the contract clause that lists the price is the one a variance breaks.

### AP-4.3 Quantity received

The quantity billed to date plus this line must not exceed the accepted quantity. No excess is allowed: the tolerance is zero units. Anything over raises `QTY_OVER_RECEIVED`. A line with nothing received at all raises `NO_RECEIPT` instead, and `QTY_OVER_RECEIVED` is not raised for that line.

### AP-4.4 Quantity ordered

The quantity billed to date plus this line must not exceed the quantity ordered on the PO line. Anything over raises `QTY_OVER_ORDERED`. It is not raised for a line that already has `QTY_OVER_RECEIVED`, but it is raised alongside `NO_RECEIPT`.

## 5. Tax

### AP-5.1 Arithmetic and rounding

Each check may be off by at most ₹1 for rounding: quantity times price against the line value, the sum of lines against the taxable total, taxable value times rate against the tax, CGST against SGST, and taxable value plus taxes against the grand total. A larger difference raises `TAX_MATH_ERROR`.

### AP-5.2 Tax type

When the supplier's state (the first two digits of its GSTIN) equals the place of supply, the invoice charges CGST and SGST. When the states differ, it charges IGST. The wrong type raises `TAX_TYPE_MISMATCH`. An invoice with no tax on it cannot have the wrong type.

### AP-5.3 GST rates

A line rate must be one of the rates valid on the invoice date: 0%, 5%, 18% and 40% for invoices dated 22 September 2025 or later; 0%, 5%, 12%, 18% and 28% before that date. When the invoice has a PO, the rate must also equal the rate on the PO line. Otherwise raise `GST_RATE_INVALID`.

## 6. Duplicate invoices

### AP-6.1 Duplicate window

An invoice is a duplicate of an earlier one that was not rejected if it has the same vendor and the same normalised invoice number. It is also a duplicate if it has the same vendor, a total within 1%, a date within 30 days, and at least 80% of the same lines. Raise `DUPLICATE_INVOICE`. Quantity checks are not raised on a duplicate, because its lines were already billed.

## 7. Approval

### AP-7.1 Approval matrix

A clerk may approve an invoice up to ₹1,00,000. A manager may approve up to ₹10,00,000. Above ₹10,00,000 the CFO approves. The limit applies to the invoice total.

### AP-7.2 Blocks and reviews

Block exceptions need a manager or above to resolve or waive: `GSTIN_INVALID`, `VENDOR_MISMATCH`, `NO_PO`, `TAX_TYPE_MISMATCH`, `TAX_MATH_ERROR`, `QTY_OVER_RECEIVED`, `QTY_OVER_ORDERED`, `DUPLICATE_INVOICE`, `BANK_CHANGED`. Review exceptions let a clerk approve with a written reason: `PRICE_VARIANCE`, `GST_RATE_INVALID`, `UNMATCHED_LINE`, `NO_RECEIPT`, `FIELD_UNVERIFIED`.

### AP-7.3 Holds for missing receipts

An invoice whose only exception is `NO_RECEIPT` is put on hold, not rejected, for up to 15 days while the goods receipt is entered. It is checked again when the receipt arrives.

### AP-7.4 Automatic approval

No invoice is approved automatically. The automatic approval limit is zero, so every invoice is approved by a person.

## 8. Bank details

### AP-8.1 Bank account on file

Payment goes only to the bank account on the vendor master. The account number on the invoice is compared with it by hash.

### AP-8.2 Bank account changes

An invoice whose bank account differs from the vendor master raises `BANK_CHANGED`. A manager or above must approve it, after a call-back to a known contact at the vendor, using a number from the vendor master and not from the invoice.
