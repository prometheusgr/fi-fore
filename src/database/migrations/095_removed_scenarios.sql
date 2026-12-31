-- Migration 095: a deleted what-if keeps a snapshot so Undo brings it back with its lines (#2466)
-- Additive only. The lines' own snapshots go in removed_forecasts; this row holds the what-if and their ids.

CREATE TABLE IF NOT EXISTS removed_scenarios (
  scenario_id INTEGER PRIMARY KEY,
  snapshot TEXT NOT NULL,
  removed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
