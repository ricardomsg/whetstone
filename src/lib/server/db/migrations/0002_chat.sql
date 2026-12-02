CREATE TABLE `chat_message` (
	`id` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`body` text NOT NULL,
	`state` text DEFAULT 'done' NOT NULL,
	`meta` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chat_message_time` ON `chat_message` (`created_at`);--> statement-breakpoint
CREATE TABLE `feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`route` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`context` text,
	`status` text DEFAULT 'open' NOT NULL,
	`resolution` text,
	`message_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `feedback_route_status` ON `feedback` (`route`,`status`);