PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text,
	`actor_id` text,
	`action` text,
	`reason` text,
	`review_ms` integer,
	`created_at` integer,
	CONSTRAINT "decisions_action" CHECK("__new_decisions"."action" IN ('approve','hold','reject','request_credit_note','release'))
);
--> statement-breakpoint
INSERT INTO `__new_decisions`("id", "invoice_id", "actor_id", "action", "reason", "review_ms", "created_at") SELECT "id", "invoice_id", "actor_id", "action", "reason", "review_ms", "created_at" FROM `decisions`;--> statement-breakpoint
DROP TABLE `decisions`;--> statement-breakpoint
ALTER TABLE `__new_decisions` RENAME TO `decisions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;