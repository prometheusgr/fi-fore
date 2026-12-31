-- Migration 044: SimpleFIN sync (#233)
-- A provider's transaction id dedups re-pulls; the partial index lets CSV rows
-- (no id) repeat and stops concurrent syncs from inserting one id twice.
-- cutover_date: rows before it came from CSV and are never pulled; NULL means
-- SimpleFIN's whole history. household_secrets holds encrypted provider tokens.

ALTER TABLE transactions ADD COLUMN external_id TEXT;

CREATE UNIQUE INDEX idx_transactions_account_external_id
  ON transactions(account, external_id)
  WHERE external_id IS NOT NULL;

ALTER TABLE bank_live_connections ADD COLUMN cutover_date TEXT;

CREATE TABLE household_secrets (
  name TEXT PRIMARY KEY,
  ciphertext BLOB NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
