-- Migration 038: Provider-neutral live connections (#232)
-- Teller shut down its API, so its connections can never sync again and are
-- dropped. A connection now links one provider account to one fi-fore
-- account, since a provider like SimpleFIN returns several accounts per bank.
-- Provider credentials are household secrets and are never stored here.

DROP TABLE IF EXISTS bank_live_connections;

CREATE TABLE bank_live_connections (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'disconnected' CHECK (sync_status IN ('connected', 'disconnected', 'error')),
  last_synced_at TIMESTAMP,
  last_error TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (provider, external_account_id)
);
