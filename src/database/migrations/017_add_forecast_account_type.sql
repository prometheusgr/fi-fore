-- Migration: Add account_type to forecasts table
-- This allows forecasts to be specific to account types (cash, credit, investment)
-- Default to 'cash' for backwards compatibility

-- Add account_type column with default 'cash'
ALTER TABLE forecasts ADD COLUMN account_type TEXT DEFAULT 'cash';

-- Update existing forecasts to have 'cash' as their account type
UPDATE forecasts SET account_type = 'cash' WHERE account_type IS NULL;
