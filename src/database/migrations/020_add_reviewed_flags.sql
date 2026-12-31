-- Migration: Add reviewed flags to forecasts and transactions
-- Purpose: Track which unmatched items have been reviewed by the user

-- Add reviewed flag to forecasts
ALTER TABLE forecasts ADD COLUMN reviewed BOOLEAN DEFAULT FALSE;
ALTER TABLE forecasts ADD COLUMN reviewed_date TIMESTAMP;

-- Add reviewed flag to transactions
ALTER TABLE transactions ADD COLUMN reviewed BOOLEAN DEFAULT FALSE;
ALTER TABLE transactions ADD COLUMN reviewed_date TIMESTAMP;

-- Create indexes for better performance when filtering reviewed items
CREATE INDEX IF NOT EXISTS idx_forecasts_reviewed ON forecasts(reviewed);
CREATE INDEX IF NOT EXISTS idx_transactions_reviewed ON transactions(reviewed);
