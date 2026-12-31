-- Migration: 023_add_forecast_end_month
-- Description: Add end_month column to forecasts table for time-bounded recurring forecasts
-- Author: System
-- Date: 2026-02-05

-- Add end_month column to forecasts table if it doesn't exist
-- This allows recurring forecasts (monthly, quarterly, yearly) to have an end date
-- Forecasts will apply from target_month (inclusive) through end_month (inclusive)
ALTER TABLE forecasts ADD COLUMN end_month TEXT;
