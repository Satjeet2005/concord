CREATE TABLE `batches` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`source` text,
	`status` text,
	`workflow_id` text,
	`doc_count` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	CONSTRAINT "batches_source" CHECK("batches"."source" IN ('upload','sample')),
	CONSTRAINT "batches_status" CHECK("batches"."status" IN ('processing','done','failed'))
);
--> statement-breakpoint
CREATE TABLE `blobs` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text,
	`size` integer NOT NULL,
	`sha256` text,
	`data` blob NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "blobs_kind" CHECK("blobs"."kind" IN ('pdf','spans')),
	CONSTRAINT "blobs_size" CHECK("blobs"."size" <= 1900000)
);
--> statement-breakpoint
CREATE TABLE `corrections` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text,
	`line_no` integer,
	`field` text,
	`old_value` text,
	`new_value` text,
	`actor_id` text,
	`created_at` integer,
	`exported` integer DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE `decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text,
	`actor_id` text,
	`action` text,
	`reason` text,
	`review_ms` integer,
	`created_at` integer,
	CONSTRAINT "decisions_action" CHECK("decisions"."action" IN ('approve','hold','reject','request_credit_note'))
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text,
	`filename` text,
	`sha256` text,
	`kind` text,
	`kind_confidence` real,
	`page_count` integer,
	`blob_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "documents_kind" CHECK("documents"."kind" IN ('po','grn','invoice','unknown'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `documents_batch_sha` ON `documents` (`batch_id`,`sha256`);--> statement-breakpoint
CREATE TABLE `embedding_cache` (
	`text_hash` text NOT NULL,
	`model` text NOT NULL,
	`dims` integer NOT NULL,
	`vector` blob NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`text_hash`, `model`)
);
--> statement-breakpoint
CREATE TABLE `eval_case_results` (
	`run_id` text,
	`case_id` text,
	`invoice_id` text,
	`expected` text,
	`actual` text,
	`passed` integer,
	PRIMARY KEY(`run_id`, `case_id`)
);
--> statement-breakpoint
CREATE TABLE `eval_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`git_sha` text,
	`split` text,
	`prompt_version` text,
	`models` text,
	`metrics` text,
	`gates_passed` integer,
	`created_at` integer
);
--> statement-breakpoint
CREATE TABLE `exceptions` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text,
	`code` text,
	`severity` text,
	`amount_at_risk_paise` integer,
	`facts` text,
	`explanation` text,
	`suggested_action` text,
	`approver_role` text,
	`citations` text,
	`status` text DEFAULT 'open',
	`created_at` integer,
	`subject` text DEFAULT 'invoice' NOT NULL,
	CONSTRAINT "exceptions_severity" CHECK("exceptions"."severity" IN ('block','review'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exceptions_key` ON `exceptions` (`invoice_id`,`code`,`subject`);--> statement-breakpoint
CREATE TABLE `field_extractions` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text,
	`line_no` integer DEFAULT 0 NOT NULL,
	`field` text,
	`value_raw` text,
	`value_norm` text,
	`span_ids` text,
	`page` integer,
	`bbox` text,
	`confidence` real,
	`grounded` integer,
	`attempt` integer,
	`prompt_version` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `field_extractions_key` ON `field_extractions` (`invoice_id`,`line_no`,`field`,`prompt_version`);--> statement-breakpoint
CREATE TABLE `grn_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`grn_id` text,
	`po_line_id` text,
	`qty_received_milli` integer,
	`qty_rejected_milli` integer,
	FOREIGN KEY (`grn_id`) REFERENCES `grns`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`po_line_id`) REFERENCES `po_lines`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `grns` (
	`id` text PRIMARY KEY NOT NULL,
	`doc_id` text,
	`grn_number` text,
	`po_id` text,
	`received_date` text,
	FOREIGN KEY (`po_id`) REFERENCES `purchase_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `grns_grn_number_unique` ON `grns` (`grn_number`);--> statement-breakpoint
CREATE TABLE `invoice_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text,
	`line_no` integer,
	`sku` text,
	`hsn` text,
	`description` text,
	`uom` text,
	`qty_milli` integer,
	`unit_price_paise` integer,
	`taxable_paise` integer,
	`gst_rate_bp` integer,
	`tax_paise` integer,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text,
	`doc_id` text,
	`vendor_id` text,
	`po_id` text,
	`invoice_number` text,
	`invoice_number_norm` text,
	`invoice_date` text,
	`supplier_gstin` text,
	`buyer_gstin` text,
	`place_of_supply` text,
	`taxable_paise` integer,
	`cgst_paise` integer,
	`sgst_paise` integer,
	`igst_paise` integer,
	`total_paise` integer,
	`bank_account_hash` text,
	`bank_account_last4` text,
	`status` text NOT NULL,
	`amount_at_risk_paise` integer DEFAULT 0,
	`required_role` text,
	`prompt_version` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `inv_batch_status` ON `invoices` (`batch_id`,`status`);--> statement-breakpoint
CREATE INDEX `inv_dupe_number` ON `invoices` (`vendor_id`,`invoice_number_norm`);--> statement-breakpoint
CREATE INDEX `inv_dupe_amount` ON `invoices` (`vendor_id`,`total_paise`,`invoice_date`);--> statement-breakpoint
CREATE TABLE `line_matches` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_line_id` text,
	`po_line_id` text,
	`score` real,
	`score_parts` text,
	`status` text,
	`billed_to_date_milli` integer,
	`received_to_date_milli` integer,
	CONSTRAINT "line_matches_status" CHECK("line_matches"."status" IN ('matched','variance','unmatched'))
);
--> statement-breakpoint
CREATE TABLE `llm_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text,
	`invoice_id` text,
	`purpose` text,
	`model` text,
	`prompt_version` text,
	`provider` text,
	`input_tokens` integer,
	`output_tokens` integer,
	`cost_micro_usd` integer,
	`paid_equiv_micro_usd` integer,
	`latency_ms` integer,
	`cache_hit` integer,
	`created_at` integer
);
--> statement-breakpoint
CREATE TABLE `model_usage` (
	`model` text NOT NULL,
	`pacific_date` text NOT NULL,
	`requests` integer DEFAULT 0 NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`model`, `pacific_date`)
);
--> statement-breakpoint
CREATE TABLE `po_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`po_id` text,
	`line_no` integer,
	`sku` text,
	`hsn` text,
	`description` text,
	`uom` text,
	`pack_size_milli` integer,
	`qty_milli` integer,
	`unit_price_paise` integer,
	`gst_rate_bp` integer,
	FOREIGN KEY (`po_id`) REFERENCES `purchase_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `purchase_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`doc_id` text,
	`po_number` text,
	`vendor_id` text,
	`buyer_gstin` text,
	`po_date` text,
	`total_paise` integer,
	FOREIGN KEY (`vendor_id`) REFERENCES `vendors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_orders_po_number_unique` ON `purchase_orders` (`po_number`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`role` text,
	`approval_limit_paise` integer,
	CONSTRAINT "users_role" CHECK("users"."role" IN ('clerk','manager','cfo'))
);
--> statement-breakpoint
CREATE TABLE `vendors` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`gstin` text,
	`state_code` text,
	`pan` text,
	`bank_account_hash` text,
	`bank_ifsc` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vendors_gstin_unique` ON `vendors` (`gstin`);