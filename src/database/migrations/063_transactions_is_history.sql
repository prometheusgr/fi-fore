-- Migration 063: rows imported older than an account's earliest stored row are history (#1113)
-- History stays out of Needs Review and the check-in, so taking an account further
-- back in time never floods the weekly review. Existing rows were reviewed as usual.

ALTER TABLE transactions ADD COLUMN is_history INTEGER NOT NULL DEFAULT 0;
