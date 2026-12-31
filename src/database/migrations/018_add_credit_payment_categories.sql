-- Migration 018: Add credit_payment_categories table
-- This table stores which categories should be treated as credit card payment categories
-- for display in the Credit View chart (shown as negative/payment bars)


CREATE TABLE IF NOT EXISTS credit_payment_categories (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES categories(id)
);

CREATE INDEX IF NOT EXISTS idx_credit_payment_categories_category
  ON credit_payment_categories(category_id);
