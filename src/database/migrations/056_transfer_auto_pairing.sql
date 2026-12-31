-- Migration 056: auto-pair transfers and remember rejected pairs (#979)
-- Additive only: a new table and a defaulted column. No existing row is rewritten.

CREATE TABLE IF NOT EXISTS transfer_pair_dismissals (
  low_transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  high_transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (low_transaction_id, high_transaction_id),
  CHECK (low_transaction_id < high_transaction_id)
);

ALTER TABLE transfers ADD COLUMN auto_paired INTEGER NOT NULL DEFAULT 0;
