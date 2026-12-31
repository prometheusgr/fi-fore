-- Migration: 005_add_forecasts_scenario_id
-- Description: Add scenario_id column to forecasts table to link forecasts to scenarios
-- Author: System
-- Date: 2025-01-15

-- Add scenario_id column to forecasts table if it doesn't exist
ALTER TABLE forecasts ADD COLUMN scenario_id INTEGER;

-- Create index for the new column
CREATE INDEX IF NOT EXISTS idx_forecasts_scenario_id ON forecasts(scenario_id);
