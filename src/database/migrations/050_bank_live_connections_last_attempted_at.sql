-- Migration 050: remember when a sync last ran (#743)
-- last_synced_at only moves on success, so a link that has never synced and one
-- whose last attempt failed both read NULL. last_attempted_at tells them apart.

ALTER TABLE bank_live_connections ADD COLUMN last_attempted_at TIMESTAMP;
