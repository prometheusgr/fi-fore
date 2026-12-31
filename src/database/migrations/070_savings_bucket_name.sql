-- Migration 070: the 20% bucket is named Savings again (#1506, reverses 064); its color is kept.

UPDATE rule_categories
SET name = 'Savings'
WHERE LOWER(TRIM(name)) = 'invest';

UPDATE budget_rules
SET description = '50% needs, 30% wants, 20% savings'
WHERE description = '50% needs, 30% wants, 20% invest';

UPDATE budget_rules
SET description = 'Classic budget rule: 50% Needs, 30% Wants, 20% Savings'
WHERE description = 'Classic budget rule: 50% Needs, 30% Wants, 20% Invest';
