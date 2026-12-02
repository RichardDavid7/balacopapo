-- Support category-level notification settings (Channel -> Category -> Space hierarchy)
-- and direct mention suppression (suppress_direct) across all 3 levels.
ALTER TABLE notification_settings ADD COLUMN category_id TEXT REFERENCES channel_categories(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE notification_settings ADD COLUMN suppress_direct INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
DROP INDEX IF EXISTS idx_notification_settings_space_row;
--> statement-breakpoint
CREATE UNIQUE INDEX idx_notification_settings_space_row ON notification_settings(user_id, space_id) WHERE channel_id IS NULL AND category_id IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX idx_notification_settings_category_row ON notification_settings(user_id, category_id) WHERE category_id IS NOT NULL;
