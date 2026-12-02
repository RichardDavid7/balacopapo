CREATE TABLE IF NOT EXISTS `space_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`space_id` text NOT NULL REFERENCES `spaces`(`id`) ON DELETE CASCADE,
	`actor_id` text REFERENCES `users`(`id`) ON DELETE SET NULL,
	`category` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`target_label` text,
	`summary` text,
	`metadata` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_space_audit_logs_space_created` ON `space_audit_logs` (`space_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_space_audit_logs_space_cat_created` ON `space_audit_logs` (`space_id`, `category`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_space_audit_logs_created` ON `space_audit_logs` (`created_at`);
