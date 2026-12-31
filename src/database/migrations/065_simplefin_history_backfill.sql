-- Migration 064: SimpleFIN backfills history a few requests a day (#1146)
-- history_backfilled_to: the oldest day fetched so far; the next window ends there.
-- NULL until the first sync, or for a link made before this migration (the sync
-- then starts from the account's earliest stored row).
-- history_empty_windows: consecutive windows with no rows; at 2 the bank has no more.

ALTER TABLE bank_live_connections ADD COLUMN history_backfilled_to TEXT;
ALTER TABLE bank_live_connections ADD COLUMN history_empty_windows INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bank_live_connections ADD COLUMN history_complete INTEGER NOT NULL DEFAULT 0;
