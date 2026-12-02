-- Add explicit deny_permissions bitmask to roles so roles support tri-state
-- permissions: Allow (permissions), Inherit/Neutral (0 in both), Deny (deny_permissions).
ALTER TABLE roles ADD COLUMN deny_permissions TEXT NOT NULL DEFAULT '0';
