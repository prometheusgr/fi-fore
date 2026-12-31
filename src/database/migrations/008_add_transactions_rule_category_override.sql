-- Migration: 008_add_transactions_rule_category_override
-- Description: Add rule_category_override_id column to transactions table for per-transaction budget rule category override
-- Author: System
-- Date: 2025-01-15

-- Add rule_category_override_id column to transactions table if it doesn't exist
ALTER TABLE transactions ADD COLUMN rule_category_override_id INTEGER;

-- Create index for the new column
CREATE INDEX IF NOT EXISTS idx_transactions_rule_category_override ON transactions(rule_category_override_id);

-- Note: Partial index omitted; full index on rule_category_override_id is sufficient here.
