-- Migration: 021_add_forecast_cancellations
-- Description: Add table to track forecast cancellations for specific months or permanently
-- Author: System
-- Date: 2026-01-30

-- Create sequence for forecast_cancellations

-- Create forecast_cancellations table
-- Tracks when a forecast is cancelled for a specific month or all future months
CREATE TABLE IF NOT EXISTS forecast_cancellations (
  id INTEGER PRIMARY KEY,
  forecast_id INTEGER NOT NULL,
  cancelled_month TEXT NOT NULL,  -- YYYY-MM format - first month of cancellation
  is_permanent BOOLEAN DEFAULT FALSE,  -- If true, cancels all future months from cancelled_month onward
  reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create indexes for efficient lookup
CREATE INDEX IF NOT EXISTS idx_forecast_cancellations_forecast_id ON forecast_cancellations(forecast_id);
CREATE INDEX IF NOT EXISTS idx_forecast_cancellations_cancelled_month ON forecast_cancellations(cancelled_month);
CREATE UNIQUE INDEX IF NOT EXISTS idx_forecast_cancellations_unique ON forecast_cancellations(forecast_id, cancelled_month);
