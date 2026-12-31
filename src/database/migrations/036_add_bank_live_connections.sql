-- Migration: 036_add_bank_live_connections
-- Description: Add a parallel table for live (Teller) bank connections,
--              kept distinct from the manual-CSV `banks` table. A bank row
--              gets at most one live_connection row (1:1 via UNIQUE bank_id).
--              No raw Teller access token is stored here — that lives only
--              in the relay service, encrypted at rest there.

CREATE TABLE IF NOT EXISTS bank_live_connections (
  id INTEGER PRIMARY KEY,
  bank_id INTEGER NOT NULL UNIQUE REFERENCES banks(id) ON DELETE CASCADE,
  institution_id TEXT NOT NULL,
  teller_enrollment_id TEXT NOT NULL,
  teller_account_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'disconnected' CHECK (sync_status IN ('connected', 'disconnected', 'error')),
  last_synced_at TIMESTAMP,
  last_error TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
