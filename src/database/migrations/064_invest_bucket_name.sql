-- Migration 063: the 20% bucket is named Invest, as PRODUCT.md › The ratio calls it (#1014)
-- Seeded colors (#FF9800 from 009, #28a745 from the app's default rule) become the one Invest color
-- (INVEST_BUCKET_COLOR); a color the household picked is kept.

UPDATE rule_categories
SET color_code = '#FF9800'
WHERE LOWER(TRIM(name)) = 'savings' AND UPPER(color_code) IN ('#FF9800', '#28A745');

UPDATE rule_categories
SET name = 'Invest'
WHERE LOWER(TRIM(name)) = 'savings';

UPDATE budget_rules
SET description = '50% needs, 30% wants, 20% invest'
WHERE description = '50% needs, 30% wants, 20% savings/debt';

UPDATE budget_rules
SET description = 'Classic budget rule: 50% Needs, 30% Wants, 20% Invest'
WHERE description = 'Classic budget rule: 50% Needs, 30% Wants, 20% Savings';
