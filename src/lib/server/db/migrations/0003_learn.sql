CREATE TABLE `learn_message` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`folder` text NOT NULL,
	`role` text NOT NULL,
	`body` text NOT NULL,
	`state` text NOT NULL,
	`starts` integer DEFAULT false NOT NULL,
	`thread_id` text,
	`run_id` text,
	`after_run` text,
	`doubt` integer DEFAULT false NOT NULL,
	`again` integer DEFAULT 0 NOT NULL,
	`problem` text,
	`created_at` integer NOT NULL,
	`at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `learn_message_key_unique` ON `learn_message` (`key`);--> statement-breakpoint
CREATE INDEX `learn_message_folder` ON `learn_message` (`folder`,`id`);--> statement-breakpoint
CREATE TABLE `learn_topic` (
	`folder` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`thread_id` text,
	`created_at` integer NOT NULL
);
