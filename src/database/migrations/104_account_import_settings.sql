-- Migration 104: an account's import settings (#2686)
-- Additive only: 0 keeps its transactions in Needs Review; a NULL default leaves uncategorized imports uncategorized.
-- Deleting the default's category drops the default, never the account.

ALTER TABLE accounts ADD COLUMN auto_reconcile INTEGER NOT NULL DEFAULT 0 CHECK (auto_reconcile IN (0, 1));
ALTER TABLE accounts ADD COLUMN default_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL;
