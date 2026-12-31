-- Migration: 034_seed_default_categories
-- Description: Create default Income and Expense categories that should always exist
-- Author: System
-- Date: 2026-03-16

-- Insert default categories if they don't already exist
-- Using INSERT OR IGNORE to make this migration idempotent
INSERT OR IGNORE INTO categories (name, parent_id, sort_order, created_at, updated_at)
VALUES 
  ('Income', NULL, -100, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('Expense', NULL, 100, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
