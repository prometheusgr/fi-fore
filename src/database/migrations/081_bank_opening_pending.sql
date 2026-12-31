-- Migration 081: an opening keeps the pending it backed out, so that charge moves it only once it lands (#2082)
ALTER TABLE bank_balance_snapshots ADD COLUMN opening_pending REAL;
ALTER TABLE bank_balance_snapshots ADD COLUMN history_window_baseline REAL;
UPDATE bank_balance_snapshots SET opening_pending = pending_total WHERE opening_balance IS NOT NULL;
