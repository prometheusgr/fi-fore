-- Migration 013: Add forecast_type column to forecasts table
-- This allows distinguishing between transaction-specific forecasts and category-level forecasts

-- Add forecast_type column with default value 'transaction'
ALTER TABLE forecasts ADD COLUMN forecast_type TEXT DEFAULT 'transaction';

-- Update existing forecasts to be 'transaction' type (explicit, even though it's the default)
UPDATE forecasts SET forecast_type = 'transaction' WHERE forecast_type IS NULL;

-- Create index for filtering by forecast type
CREATE INDEX idx_forecasts_type ON forecasts(forecast_type);
