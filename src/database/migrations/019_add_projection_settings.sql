-- Migration 019: Add projection_settings table
-- Stores user-configurable projection assumptions for decade-scale projections


CREATE TABLE IF NOT EXISTS projection_settings (
  id INTEGER PRIMARY KEY,
  setting_key VARCHAR(50) NOT NULL UNIQUE,
  setting_value DECIMAL(10, 4) NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  description TEXT,
  setting_type VARCHAR(20) DEFAULT 'percentage',
  min_value DECIMAL(10, 4),
  max_value DECIMAL(10, 4),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Seed default projection settings
INSERT INTO projection_settings (setting_key, setting_value, display_name, description, setting_type, min_value, max_value) VALUES
  ('investment_growth_rate', 7.0, 'Investment Growth Rate', 'Expected annual return on investment accounts', 'percentage', 0, 20),
  ('inflation_rate', 3.0, 'Inflation Rate', 'Expected annual inflation rate for expense adjustments', 'percentage', 0, 15),
  ('savings_interest_rate', 4.0, 'Savings Interest Rate', 'Expected annual interest rate on cash/savings accounts', 'percentage', 0, 10);

CREATE INDEX IF NOT EXISTS idx_projection_settings_key ON projection_settings(setting_key);
