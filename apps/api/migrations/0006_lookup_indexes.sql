CREATE INDEX `grn_lines_grn` ON `grn_lines` (`grn_id`);--> statement-breakpoint
CREATE INDEX `grn_lines_po_line` ON `grn_lines` (`po_line_id`);--> statement-breakpoint
CREATE INDEX `grns_po` ON `grns` (`po_id`);--> statement-breakpoint
CREATE INDEX `invoice_lines_invoice` ON `invoice_lines` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `po_lines_po` ON `po_lines` (`po_id`);