-- Migration 098: a home, a car or another thing the household owns, at the value it entered (#2501)
-- Additive only: a new table. Nothing is fetched; a value holds until the household changes it.
-- Deleting the loan account that paid for it leaves the thing with no loan.

CREATE TABLE IF NOT EXISTS owned_assets (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('home', 'car', 'other')),
  name TEXT NOT NULL,
  value REAL NOT NULL CHECK (value >= 0),
  value_month TEXT NOT NULL,
  loan_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
