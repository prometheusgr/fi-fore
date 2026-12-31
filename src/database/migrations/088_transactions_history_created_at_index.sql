-- Migration 088: the last-import lookup reads the newest non-history created_at from an index, not the whole table (#2368)
-- Additive only: one index. Same answers, no data touched.
CREATE INDEX IF NOT EXISTS idx_transactions_is_history_created_at ON transactions(is_history, created_at);
