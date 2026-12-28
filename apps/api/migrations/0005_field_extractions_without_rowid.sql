PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_field_extractions` (
	`id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`line_no` integer DEFAULT 0 NOT NULL,
	`field` text NOT NULL,
	`value_raw` text,
	`value_norm` text,
	`span_ids` text,
	`page` integer,
	`bbox` text,
	`confidence` real,
	`grounded` integer,
	`attempt` integer,
	`prompt_version` text NOT NULL,
	PRIMARY KEY(`invoice_id`, `line_no`, `field`, `prompt_version`)
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_field_extractions`("id", "invoice_id", "line_no", "field", "value_raw", "value_norm", "span_ids", "page", "bbox", "confidence", "grounded", "attempt", "prompt_version") SELECT "id", "invoice_id", "line_no", "field", "value_raw", "value_norm", "span_ids", "page", "bbox", "confidence", "grounded", "attempt", "prompt_version" FROM `field_extractions`;--> statement-breakpoint
DROP TABLE `field_extractions`;--> statement-breakpoint
ALTER TABLE `__new_field_extractions` RENAME TO `field_extractions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;