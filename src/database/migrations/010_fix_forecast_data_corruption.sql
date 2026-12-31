-- Migration: 010_fix_forecast_data_corruption
-- Description: Fix corrupted forecast data and validate scenario linking
-- Purpose: Clean up data from development to ensure clean database initialization
-- Date: 2025-12-16

-- Fix 1: Clear corrupted target_month values that contain non-date text
-- Example: "Monthly Salary" instead of YYYY-MM format
UPDATE forecasts
SET target_month = NULL
WHERE target_month IS NOT NULL
  AND target_month NOT LIKE '____-__'
  AND frequency IN ('once', 'monthly', 'quarterly', 'yearly');

-- Fix 2: Unlink standalone forecast items that were incorrectly linked to scenarios
-- These items should either be standalone or properly managed through scenarios,
-- not incorrectly linked with edit buttons hidden but no scenario management interface
--
-- This specifically addresses items that appear to be "orphaned" - linked to scenarios
-- but not meant to be scenario-managed items. In a clean database, this shouldn't happen,
-- but this cleanup ensures consistency.
--
-- Only uncomment if you have specific items to unlink:
-- UPDATE forecasts
-- SET scenario_id = NULL
-- WHERE id IN (37)  -- a paycheck was incorrectly linked to Salaries scenario
-- AND frequency = 'monthly'
-- AND scenario_id IS NOT NULL;

-- Verify data integrity
-- This shows any items with potential issues:
-- SELECT
--   id, category, amount, frequency, target_month, scenario_id,
--   CASE
--     WHEN frequency = 'once' AND target_month IS NULL THEN 'ERROR: one-time item without target_month'
--     WHEN target_month IS NOT NULL AND target_month NOT LIKE '____-__' THEN 'ERROR: invalid target_month format'
--     ELSE 'OK'
--   END as status
-- FROM forecasts
-- WHERE frequency IN ('once', 'monthly', 'quarterly', 'yearly')
-- ORDER BY status DESC, id;
