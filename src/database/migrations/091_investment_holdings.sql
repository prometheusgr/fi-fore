-- Migration 091: the positions an investment account's bank lists, as of the last sync (#2420)
-- Additive only: a new table. Each sync replaces an account's rows; deleting the account deletes them.

CREATE TABLE IF NOT EXISTS investment_holdings (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  description TEXT NOT NULL,
  shares REAL NOT NULL,
  market_value REAL NOT NULL,
  currency TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_investment_holdings_account ON investment_holdings (account_id);
