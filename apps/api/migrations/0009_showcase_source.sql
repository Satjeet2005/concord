PRAGMA defer_foreign_keys = true;--> statement-breakpoint
CREATE TABLE `__new_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`source` text,
	`status` text,
	`workflow_id` text,
	`doc_count` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	CONSTRAINT "batches_source" CHECK("__new_batches"."source" IN ('upload','sample','showcase')),
	CONSTRAINT "batches_status" CHECK("__new_batches"."status" IN ('processing','done','failed'))
);
--> statement-breakpoint
INSERT INTO `__new_batches`("id", "name", "source", "status", "workflow_id", "doc_count", "created_at", "completed_at") SELECT "id", "name", "source", "status", "workflow_id", "doc_count", "created_at", "completed_at" FROM `batches`;--> statement-breakpoint
CREATE TABLE `__documents_keep` AS SELECT * FROM `documents`;--> statement-breakpoint
DROP TABLE `documents`;--> statement-breakpoint
DROP TABLE `batches`;--> statement-breakpoint
ALTER TABLE `__new_batches` RENAME TO `batches`;--> statement-breakpoint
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
INSERT INTO `documents`("id", "batch_id", "filename", "sha256", "kind", "kind_confidence", "page_count", "blob_key", "created_at") SELECT "id", "batch_id", "filename", "sha256", "kind", "kind_confidence", "page_count", "blob_key", "created_at" FROM `__documents_keep`;--> statement-breakpoint
DROP TABLE `__documents_keep`;--> statement-breakpoint
CREATE UNIQUE INDEX `documents_batch_sha` ON `documents` (`batch_id`,`sha256`);--> statement-breakpoint
