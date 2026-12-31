-- Migration: 001_initial_schema
-- Description: Create initial database schema with all base tables, sequences, and indexes
-- Author: System
-- Date: 2025-01-15

-- Create sequences

-- Create transactions table
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  date TEXT,
  account TEXT,
  description TEXT,
  amount DOUBLE,
  category TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create categories table with hierarchical support
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  parent_id INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create accounts table with account type support
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  account_type TEXT NOT NULL CHECK (account_type IN ('cash', 'credit', 'investment')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create forecasts table for monthly budget forecasting
CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL,
  amount DOUBLE NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'quarterly', 'yearly', 'once')),
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create statement_balances table for tracking end-of-month/statement balances
CREATE TABLE IF NOT EXISTS statement_balances (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL,
  statement_date TEXT NOT NULL,
  balance DOUBLE NOT NULL,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create scenarios table for financial planning scenarios
CREATE TABLE IF NOT EXISTS scenarios (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT false,
  start_month TEXT NOT NULL,
  end_month TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create reconciliation_matches table for linking forecasts to actual transactions
CREATE TABLE IF NOT EXISTS reconciliation_matches (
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

-- Create indexes for better performance
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category);
CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(account);
CREATE INDEX IF NOT EXISTS idx_transactions_date_category ON transactions(date, category);
CREATE INDEX IF NOT EXISTS idx_transactions_account_date ON transactions(account, date);
CREATE INDEX IF NOT EXISTS idx_transactions_amount ON transactions(amount);
CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_name ON categories(name);
CREATE INDEX IF NOT EXISTS idx_accounts_name ON accounts(name);
CREATE INDEX IF NOT EXISTS idx_accounts_type ON accounts(account_type);
CREATE INDEX IF NOT EXISTS idx_forecasts_category ON forecasts(category);
CREATE INDEX IF NOT EXISTS idx_forecasts_frequency ON forecasts(frequency);
CREATE INDEX IF NOT EXISTS idx_statement_balances_account ON statement_balances(account_id);
CREATE INDEX IF NOT EXISTS idx_statement_balances_date ON statement_balances(statement_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_statement_balances_unique ON statement_balances(account_id, statement_date);
CREATE INDEX IF NOT EXISTS idx_scenarios_active ON scenarios(is_active);
CREATE INDEX IF NOT EXISTS idx_scenarios_start_month ON scenarios(start_month);
CREATE INDEX IF NOT EXISTS idx_reconciliation_forecast ON reconciliation_matches(forecast_item_id);
CREATE INDEX IF NOT EXISTS idx_reconciliation_transaction ON reconciliation_matches(transaction_id);
CREATE INDEX IF NOT EXISTS idx_reconciliation_type ON reconciliation_matches(match_type);
