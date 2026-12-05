CREATE INDEX IF NOT EXISTS idx_messages_channel_created_id ON messages(channel_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_dm_messages_channel_created_id ON dm_messages(dm_channel_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_ip_bans_source_user ON ip_bans(source_user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_space_folders_user ON space_folders(user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_polls_message ON polls(message_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_personal_stickers_sticker ON personal_stickers(sticker_id);
