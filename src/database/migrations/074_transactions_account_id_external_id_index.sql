-- Migration 074: a live sync looks its external ids up by account key, not stored name (#1724)
CREATE INDEX IF NOT EXISTS idx_transactions_account_id_external_id ON transactions(account_id, external_id) WHERE external_id IS NOT NULL;
