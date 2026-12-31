-- Migration 061: pending charges seen with each bank balance (#1009)
-- Pending charges are not imported, but the bank's balance may already include them, so the
-- check nets them out. Read only by the balance check, like the rest of the snapshot.

ALTER TABLE bank_balance_snapshots ADD COLUMN pending_total REAL NOT NULL DEFAULT 0;
