-- Migration: 007_add_accounts_default_rule_category
-- Description: Add default_rule_category_id column to accounts table for default budget rule category mapping
-- Author: System
-- Date: 2025-01-15

-- Add default_rule_category_id column to accounts table if it doesn't exist
ALTER TABLE accounts ADD COLUMN default_rule_category_id INTEGER;

-- Create index for the new column
CREATE INDEX IF NOT EXISTS idx_accounts_default_rule_category ON accounts(default_rule_category_id);
