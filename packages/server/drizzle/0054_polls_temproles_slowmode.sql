ALTER TABLE `polls` ADD `hide_results_until_closed` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `member_roles` ADD `expires_at` integer;
--> statement-breakpoint
CREATE INDEX `idx_member_roles_expires_at` ON `member_roles` (`expires_at`) WHERE `expires_at` IS NOT NULL;
--> statement-breakpoint
ALTER TABLE `channels` ADD `slowmode_seconds` integer DEFAULT 0 NOT NULL;
