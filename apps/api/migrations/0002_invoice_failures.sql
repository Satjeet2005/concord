CREATE TABLE `invoice_failures` (
	`invoice_id` text PRIMARY KEY NOT NULL,
	`reason` text NOT NULL,
	`detail` text,
	`step` text,
	`created_at` integer NOT NULL
);
