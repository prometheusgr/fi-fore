-- Migration 092: each request fi-fore sends to SimpleFIN Bridge's /accounts, for the 24-hour count beside Sync now (#2441)
-- Additive only: a new table. Rows older than 7 days are pruned as new ones are written.

CREATE TABLE IF NOT EXISTS simplefin_requests (
  id INTEGER PRIMARY KEY,
  requested_at TIMESTAMP NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('sync', 'backfill', 'accounts')),
  http_status INTEGER,
  warned INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_simplefin_requests_requested_at ON simplefin_requests (requested_at);
