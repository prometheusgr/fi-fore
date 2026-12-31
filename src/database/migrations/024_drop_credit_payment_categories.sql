-- Migration 024: Drop credit_payment_categories table
-- This table is no longer needed as credit payments are now detected
-- automatically based on account type (positive amounts on credit accounts)

DROP INDEX IF EXISTS idx_credit_payment_categories_category;

DROP TABLE IF EXISTS credit_payment_categories;

-- Sequences are not used in SQLite; nothing to drop here.
