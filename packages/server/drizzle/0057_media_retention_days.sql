ALTER TABLE `instance_settings` ADD `media_retention_days` integer;
--> statement-breakpoint
ALTER TABLE `attachments` ADD `retain_files` integer DEFAULT 0 NOT NULL;
