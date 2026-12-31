-- Migration: 014_add_forecast_delays
-- Description: Add table to track forecast delays/skips for specific months
-- Author: System
-- Date: 2024-12-21

-- Create sequence for forecast_delays

-- Create forecast_delays table
-- Tracks when a forecast is delayed from one month to another
CREATE TABLE IF NOT EXISTS forecast_delays (
  id INTEGER PRIMARY KEY,
  forecast_id INTEGER NOT NULL,
  from_month TEXT NOT NULL,
  to_month TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create indexes for efficient lookup
CREATE INDEX IF NOT EXISTS idx_forecast_delays_forecast_id ON forecast_delays(forecast_id);
CREATE INDEX IF NOT EXISTS idx_forecast_delays_from_month ON forecast_delays(from_month);
CREATE INDEX IF NOT EXISTS idx_forecast_delays_to_month ON forecast_delays(to_month);
CREATE UNIQUE INDEX IF NOT EXISTS idx_forecast_delays_unique ON forecast_delays(forecast_id, from_month);
