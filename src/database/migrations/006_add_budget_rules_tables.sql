-- Migration: 006_add_budget_rules_tables
-- Description: Create budget_rules, rule_categories, and category_rule_mappings tables for budget allocation rules
-- Author: System
-- Date: 2025-01-15

-- Create sequences

-- Create budget_rules table
CREATE TABLE IF NOT EXISTS budget_rules (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  is_active BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create rule_categories table
CREATE TABLE IF NOT EXISTS rule_categories (
  id INTEGER PRIMARY KEY,
  budget_rule_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  percentage DOUBLE NOT NULL,
  display_order INTEGER DEFAULT 0,
  color_code TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(budget_rule_id, name)
);

-- Create category_rule_mappings table
CREATE TABLE IF NOT EXISTS category_rule_mappings (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL,
  rule_category_id INTEGER NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(category_id, rule_category_id)
);

-- Create indexes
CREATE INDEX IF NOT EXISTS idx_budget_rules_active ON budget_rules(is_active);
CREATE INDEX IF NOT EXISTS idx_rule_categories_budget_rule ON rule_categories(budget_rule_id);
CREATE INDEX IF NOT EXISTS idx_category_rule_mappings_category ON category_rule_mappings(category_id);
CREATE INDEX IF NOT EXISTS idx_category_rule_mappings_rule_category ON category_rule_mappings(rule_category_id);
