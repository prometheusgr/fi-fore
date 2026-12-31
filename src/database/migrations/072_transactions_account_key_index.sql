-- Migration 072: index the case- and space-blind account name the account join matches on (#1709)
CREATE INDEX IF NOT EXISTS idx_transactions_account_key_date ON transactions(LOWER(TRIM(account)), date);
