CREATE TABLE `llm_recordings` (
	`key` text PRIMARY KEY NOT NULL,
	`record` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `llm_calls` ADD `source` text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE `llm_calls` ADD `attempts` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `llm_calls` ADD `steps` integer DEFAULT 1 NOT NULL;