ALTER TABLE `messages` ADD `pinned` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `messages` ADD `pinned_at` integer;
--> statement-breakpoint
ALTER TABLE `messages` ADD `pinned_by` text;
--> statement-breakpoint
ALTER TABLE `roles` ADD `hoist` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `roles` ADD `mentionable` integer DEFAULT 0 NOT NULL;
