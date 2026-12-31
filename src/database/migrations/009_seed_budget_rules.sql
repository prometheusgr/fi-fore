-- Migration: 009_seed_budget_rules
-- Description: Insert default 50/30/20 budget rule and categories if no active rule exists
-- Author: System
-- Date: 2025-01-15

-- Insert 50/30/20 rule if no active rule exists
INSERT INTO budget_rules (name, description, is_active)
SELECT '50/30/20 Rule', '50% needs, 30% wants, 20% savings/debt', true
WHERE NOT EXISTS (
  SELECT 1 FROM budget_rules WHERE is_active = true
);

-- Insert rule categories for the 50/30/20 rule
INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code)
SELECT
  br.id,
  'Needs',
  50,
  0,
  '#4CAF50'
FROM budget_rules br
WHERE br.name = '50/30/20 Rule'
  AND NOT EXISTS (
    SELECT 1 FROM rule_categories rc
    WHERE rc.budget_rule_id = br.id AND rc.name = 'Needs'
  );

INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code)
SELECT
  br.id,
  'Wants',
  30,
  1,
  '#2196F3'
FROM budget_rules br
WHERE br.name = '50/30/20 Rule'
  AND NOT EXISTS (
    SELECT 1 FROM rule_categories rc
    WHERE rc.budget_rule_id = br.id AND rc.name = 'Wants'
  );

INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code)
SELECT
  br.id,
  'Savings',
  20,
  2,
  '#FF9800'
FROM budget_rules br
WHERE br.name = '50/30/20 Rule'
  AND NOT EXISTS (
    SELECT 1 FROM rule_categories rc
    WHERE rc.budget_rule_id = br.id AND rc.name = 'Savings'
  );
