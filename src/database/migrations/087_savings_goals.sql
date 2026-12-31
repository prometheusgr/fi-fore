-- Migration 087: savings goals, each owning one Savings plan item by reference (#2301)
-- Additive only: a new table. Deleting the plan item elsewhere leaves the goal, which then says it has none.

CREATE TABLE IF NOT EXISTS savings_goals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  target_month TEXT NOT NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  forecast_id INTEGER REFERENCES forecasts(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
