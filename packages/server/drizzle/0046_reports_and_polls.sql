CREATE TABLE IF NOT EXISTS `instance_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`reporter_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
	`target_type` text NOT NULL,
	`target_user_id` text REFERENCES `users`(`id`) ON DELETE SET NULL,
	`target_message_id` text,
	`channel_id` text,
	`space_id` text,
	`reason` text NOT NULL,
	`details` text,
	`message_snapshot` text,
	`status` text DEFAULT 'open' NOT NULL,
	`resolved_by` text REFERENCES `users`(`id`) ON DELETE SET NULL,
	`resolution_note` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_instance_reports_status_created` ON `instance_reports` (`status`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_instance_reports_target_user` ON `instance_reports` (`target_user_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `polls` (
	`id` text PRIMARY KEY NOT NULL,
	`channel_id` text NOT NULL,
	`space_id` text,
	`message_id` text,
	`creator_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
	`question` text NOT NULL,
	`is_anonymous` integer DEFAULT 0 NOT NULL,
	`max_selections` integer DEFAULT 1 NOT NULL,
	`closes_at` integer,
	`closed_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_polls_channel` ON `polls` (`channel_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `poll_options` (
	`id` text PRIMARY KEY NOT NULL,
	`poll_id` text NOT NULL REFERENCES `polls`(`id`) ON DELETE CASCADE,
	`label` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_poll_options_poll` ON `poll_options` (`poll_id`, `position`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `poll_votes` (
	`poll_id` text NOT NULL REFERENCES `polls`(`id`) ON DELETE CASCADE,
	`option_id` text NOT NULL REFERENCES `poll_options`(`id`) ON DELETE CASCADE,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`poll_id`, `option_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_poll_votes_poll_user` ON `poll_votes` (`poll_id`, `user_id`);
