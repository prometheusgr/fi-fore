-- Migration 054: link two transactions as one transfer (#804)
-- Additive only: a new table and a nullable column. No existing row is rewritten.
-- Deleting a transfer clears transfer_id on its legs, which is how Unpair works.

CREATE TABLE IF NOT EXISTS transfers (
  id INTEGER PRIMARY KEY,
  from_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  forecast_item_id INTEGER REFERENCES forecasts(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CHECK (from_account_id <> to_account_id)
);

ALTER TABLE transactions ADD COLUMN transfer_id INTEGER REFERENCES transfers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_transfer ON transactions(transfer_id);
