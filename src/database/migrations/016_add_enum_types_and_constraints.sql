-- Migration: 016_add_enum_types_and_constraints
-- Description: Enforce type constraints via SQLite-compatible CHECK clauses
-- Author: System
-- Date: 2025-12-26

-- ============================================================================
-- RECREATE ACCOUNTS TABLE WITH CHECK CONSTRAINT
-- ============================================================================
CREATE TEMPORARY TABLE accounts_backup AS SELECT * FROM accounts;

DROP INDEX IF EXISTS idx_accounts_name;
DROP INDEX IF EXISTS idx_accounts_type;
DROP INDEX IF EXISTS idx_accounts_default_rule_category;

DROP TABLE accounts;

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  account_type TEXT NOT NULL CHECK (account_type IN ('cash', 'credit', 'investment')),
  default_rule_category_id INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO accounts (id, name, account_type, default_rule_category_id, created_at, updated_at)
SELECT id, name, account_type, default_rule_category_id, created_at, updated_at
FROM accounts_backup;

CREATE INDEX idx_accounts_name ON accounts(name);
CREATE INDEX idx_accounts_type ON accounts(account_type);
CREATE INDEX idx_accounts_default_rule_category ON accounts(default_rule_category_id);

DROP TABLE accounts_backup;

-- ============================================================================
-- RECREATE FORECASTS TABLE WITH CHECK CONSTRAINTS
-- ============================================================================
CREATE TEMPORARY TABLE forecasts_backup AS SELECT * FROM forecasts;

DROP INDEX IF EXISTS idx_forecasts_category;
DROP INDEX IF EXISTS idx_forecasts_frequency;
DROP INDEX IF EXISTS idx_forecasts_scenario_id;
DROP INDEX IF EXISTS idx_forecasts_type;

DROP TABLE forecasts;

CREATE TABLE forecasts (
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL,
  amount DOUBLE NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'quarterly', 'yearly', 'once')),
  target_month TEXT,
  scenario_id INTEGER,
  forecast_type TEXT DEFAULT 'transaction' CHECK (forecast_type IN ('transaction', 'category')),
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO forecasts (id, category, amount, frequency, target_month, scenario_id, forecast_type, notes, created_at, updated_at)
SELECT id, category, amount, frequency, target_month, scenario_id,
       COALESCE(forecast_type, 'transaction'), notes, created_at, updated_at
FROM forecasts_backup;

CREATE INDEX idx_forecasts_category ON forecasts(category);
CREATE INDEX idx_forecasts_frequency ON forecasts(frequency);
CREATE INDEX idx_forecasts_scenario_id ON forecasts(scenario_id);
CREATE INDEX idx_forecasts_type ON forecasts(forecast_type);

DROP TABLE forecasts_backup;

-- ============================================================================
-- RECREATE RECONCILIATION_MATCHES TABLE WITH CHECK CONSTRAINT
-- ============================================================================
CREATE TEMPORARY TABLE reconciliation_matches_backup AS SELECT * FROM reconciliation_matches;

DROP INDEX IF EXISTS idx_reconciliation_forecast;
DROP INDEX IF EXISTS idx_reconciliation_transaction;
DROP INDEX IF EXISTS idx_reconciliation_type;

DROP TABLE reconciliation_matches;

CREATE TABLE reconciliation_matches (
  id INTEGER PRIMARY KEY,
  forecast_item_id INTEGER NOT NULL,
  transaction_id INTEGER NOT NULL,
  match_type TEXT NOT NULL CHECK (match_type IN ('manual', 'auto', 'suggested')),
  match_confidence INTEGER,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(forecast_item_id, transaction_id)
);

INSERT INTO reconciliation_matches (id, forecast_item_id, transaction_id, match_type, match_confidence, notes, created_at, updated_at)
SELECT id, forecast_item_id, transaction_id, match_type, match_confidence, notes, created_at, updated_at
FROM reconciliation_matches_backup;

CREATE INDEX idx_reconciliation_forecast ON reconciliation_matches(forecast_item_id);
CREATE INDEX idx_reconciliation_transaction ON reconciliation_matches(transaction_id);
CREATE INDEX idx_reconciliation_type ON reconciliation_matches(match_type);

DROP TABLE reconciliation_matches_backup;

-- ============================================================================
-- DATA QUALITY VIEWS (inline expressions — no macros in SQLite)
-- ============================================================================

CREATE VIEW IF NOT EXISTS data_quality_transactions AS
SELECT
  id,
  date,
  amount,
  CASE WHEN amount IS NOT NULL AND (amount < -10000000 OR amount > 10000000)
       THEN 'Amount out of range' ELSE NULL END AS amount_issue,
  CASE WHEN date IS NOT NULL AND (date < '2000-01-01' OR date > date('now', '+1 year'))
       THEN 'Date out of range' ELSE NULL END AS date_issue
FROM transactions
WHERE
  (amount IS NOT NULL AND (amount < -10000000 OR amount > 10000000))
  OR (date IS NOT NULL AND (date < '2000-01-01' OR date > date('now', '+1 year')));

CREATE VIEW IF NOT EXISTS data_quality_forecasts AS
SELECT
  id,
  category,
  amount,
  CASE WHEN amount IS NOT NULL AND (amount < -10000000 OR amount > 10000000)
       THEN 'Amount out of range' ELSE NULL END AS amount_issue
FROM forecasts
WHERE amount IS NOT NULL AND (amount < -10000000 OR amount > 10000000);

CREATE VIEW IF NOT EXISTS data_quality_rule_categories AS
SELECT
  id,
  name,
  percentage,
  CASE WHEN percentage IS NOT NULL AND (percentage < 0 OR percentage > 100)
       THEN 'Percentage out of range (0-100)' ELSE NULL END AS percentage_issue
FROM rule_categories
WHERE percentage IS NOT NULL AND (percentage < 0 OR percentage > 100);

CREATE VIEW IF NOT EXISTS data_quality_summary AS
SELECT 'transactions' AS table_name, COUNT(*) AS issue_count FROM data_quality_transactions
UNION ALL
SELECT 'forecasts' AS table_name, COUNT(*) AS issue_count FROM data_quality_forecasts
UNION ALL
SELECT 'rule_categories' AS table_name, COUNT(*) AS issue_count FROM data_quality_rule_categories;
