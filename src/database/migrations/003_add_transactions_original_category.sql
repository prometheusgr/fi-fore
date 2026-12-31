-- Migration: 003_add_transactions_original_category
-- Description: Add original_category column to transactions table to preserve import data
-- Author: System
-- Date: 2025-01-15

-- Add original_category column to transactions table if it doesn't exist
ALTER TABLE transactions ADD COLUMN original_category TEXT;

-- Populate original_category with existing category values for historical data
UPDATE transactions SET original_category = category WHERE original_category IS NULL;
