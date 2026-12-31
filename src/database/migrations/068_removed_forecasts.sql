-- Migration 068: a removed category budget keeps a snapshot so Undo restores it with its links (#1241)
-- Deleting a forecast cascades its matches, delays, cancellations and reviews away; the snapshot holds
-- the forecast row and those rows as JSON, written in the same transaction as the delete.

CREATE TABLE IF NOT EXISTS removed_forecasts (
  forecast_id INTEGER PRIMARY KEY,
  snapshot TEXT NOT NULL,
  removed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
