-- Migration 080: remember the ledger a bank opening was last aligned to (#1991)
-- A backfill or CSV import moves the opening by the history it adds, but the write can fail after the
-- rows land, or a statement balance can hold the opening while it does. history_baseline keeps the
-- ledger through the anchor's day from before such an import, so a later sync settles what is owed.
-- NULL: nothing owed.

ALTER TABLE bank_balance_snapshots ADD COLUMN history_baseline REAL;
