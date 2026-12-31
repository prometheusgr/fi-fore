-- Migration 083: a credit account the household marks as a loan, with its rate and planned payment (#1892)
-- Additive only: the account stays credit everywhere else; a row here is what makes it a loan on Years.
-- Either term may be missing; Years then holds the balance and says which one.

CREATE TABLE IF NOT EXISTS loans (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  annual_rate REAL CHECK (annual_rate IS NULL OR (annual_rate >= 0 AND annual_rate < 100)),
  payment_forecast_id INTEGER REFERENCES forecasts(id) ON DELETE SET NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
