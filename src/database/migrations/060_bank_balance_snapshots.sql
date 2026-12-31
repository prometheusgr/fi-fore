-- Migration 059: the bank's own balance per account, kept apart from statement_balances (#748)
-- A snapshot is evidence for a check, never an input to calculated_balance. One row per
-- account per bank date, so a re-sync of the same date updates it. opening_balance is the
-- starting balance backed out of the bank's first report when the account has no statement
-- balance; it is set once, on the account's first snapshot, and read only by the check.

CREATE TABLE bank_balance_snapshots (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  balance_date TEXT NOT NULL,
  balance REAL NOT NULL,
  opening_balance REAL,
  recorded_on TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (account_id, balance_date)
);
