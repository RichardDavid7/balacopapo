-- Grant newly added default-on permissions (CREATE_POLLS, USE_STREAM_POINTER,
-- CUSTOM_STREAM_BITRATE, USE_P2P, SET_VOICE_STATUS) to existing @everyone roles.
-- Bitmask = (1<<16) | (1<<30) | (1<<31) | (1<<32) | (1<<33) = 16106192896.
UPDATE roles
SET permissions = CAST((CAST(permissions AS INTEGER) | 16106192896) AS TEXT)
WHERE id = space_id AND permissions GLOB '[0-9]*';
