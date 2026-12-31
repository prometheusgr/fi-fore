-- Migration: 012_add_ignore_budget_category
-- Description: Add "Ignore" budget rule category for transfers and credit payments
-- Author: System
-- Date: 2025-12-17

-- Add "Ignore" category to existing budget rules
-- This category is used for transactions that should be excluded from spending ratios
-- (e.g., transfers between accounts, credit card payments)
INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code)
SELECT
  br.id,
  'Ignore',
  0,
  3,
  '#9E9E9E'
FROM budget_rules br
WHERE br.is_active = true
  AND NOT EXISTS (
    SELECT 1 FROM rule_categories rc
    WHERE rc.budget_rule_id = br.id AND rc.name = 'Ignore'
  );
