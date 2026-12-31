-- Migration: 004_add_forecasts_target_month
-- Description: Add target_month column to forecasts table for one-time forecasts
-- Author: System
-- Date: 2025-01-15

-- Add target_month column to forecasts table if it doesn't exist
ALTER TABLE forecasts ADD COLUMN target_month TEXT;
