-- Migration 057: a bank login that needs a sign-in has its own sync status (#740)
-- SQLite can't alter a CHECK, so the table is rebuilt; no other table references it.

CREATE TABLE bank_live_connections_new (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'disconnected' CHECK (sync_status IN ('connected', 'disconnected', 'error', 'needs_reauth')),
  last_synced_at TIMESTAMP,
  last_error TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  cutover_date TEXT,
  external_connection_id TEXT,
  last_attempted_at TIMESTAMP,
  UNIQUE (provider, external_account_id)
);

INSERT INTO bank_live_connections_new (
  id, account_id, provider, external_account_id, sync_status, last_synced_at, last_error,
  created_at, updated_at, cutover_date, external_connection_id, last_attempted_at
)
SELECT
  id, account_id, provider, external_account_id, sync_status, last_synced_at, last_error,
  created_at, updated_at, cutover_date, external_connection_id, last_attempted_at
FROM bank_live_connections;

DROP TABLE bank_live_connections;
ALTER TABLE bank_live_connections_new RENAME TO bank_live_connections;
