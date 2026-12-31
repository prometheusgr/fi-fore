-- Migration 077: how many pending rows made each snapshot's pending_total (#1889)
-- Cash Status names the pending spend it leaves out, with its transaction count.

ALTER TABLE bank_balance_snapshots ADD COLUMN pending_count INTEGER NOT NULL DEFAULT 0;
